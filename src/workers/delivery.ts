import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { classify, decide, type Result, type RetryConfig } from '../modules/deliveries/retry.js';
import { decryptSecret, sign } from '../modules/security/crypto.js';
import { postWebhook } from '../modules/security/http-client.js';
import { isBlocked } from '../modules/security/ssrf.js';

export type Claimed = {
  id: string;
  tenantId: string;
  eventId: string;
  endpointId: string;
  status: string;
  attemptsCount: number;
  runAttempts: number;
  lockToken: string;
  timeoutMs: number; // snapshot taken at fan-out; the lease is based on the same value
  eventType: string;
  occurredAt: string; // raw SQL returns timestamps as strings
  eventPayload: unknown;
  endpointUrl: string; // current URL, so a replay reaches the fixed address
  encryptedSecret: string;
};

// One statement: pick a due delivery, lease it and fetch what is needed to send it
export async function claim(db: NodePgDatabase, maxAttempts = 8): Promise<Claimed | null> {
  // The lease expired on the last allowed attempt: stop retrying
  const exhausted = sql`due.status = 'processing' AND due.run_attempts >= ${maxAttempts}`;
  // For a processing row, next_attempt_at is the time its lease expires
  const lease = sql`now() + make_interval(secs => ceil(due.timeout_ms / 1000.0)::int + 30)`;

  while (true) {
    const { rows } = await db.execute(sql`
      WITH due AS (
        SELECT id, status, run_attempts, timeout_ms
        FROM deliveries
        WHERE status IN ('queued', 'retry_scheduled', 'processing')
          AND next_attempt_at <= now()
          -- Paused endpoints keep their deliveries waiting
          AND EXISTS (
            SELECT 1 FROM endpoints
            WHERE endpoints.id = deliveries.endpoint_id AND endpoints.status = 'active'
          )
        ORDER BY next_attempt_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      ),
      updated AS (
        UPDATE deliveries d
        SET
          status = CASE WHEN ${exhausted} THEN 'dead_lettered' ELSE 'processing' END,
          lock_token = CASE WHEN ${exhausted} THEN NULL ELSE gen_random_uuid() END,
          locked_until = CASE WHEN ${exhausted} THEN NULL ELSE ${lease} END,
          next_attempt_at = CASE WHEN ${exhausted} THEN d.next_attempt_at ELSE ${lease} END,
          -- Counted before sending, so a crash still uses up an attempt
          attempts_count = CASE WHEN ${exhausted} THEN d.attempts_count ELSE d.attempts_count + 1 END,
          run_attempts = CASE WHEN ${exhausted} THEN d.run_attempts ELSE d.run_attempts + 1 END,
          updated_at = now()
        FROM due
        WHERE d.id = due.id
        RETURNING
          d.id,
          d.tenant_id AS "tenantId",
          d.event_id AS "eventId",
          d.endpoint_id AS "endpointId",
          d.status,
          d.attempts_count AS "attemptsCount",
          d.run_attempts AS "runAttempts",
          d.lock_token AS "lockToken",
          d.timeout_ms AS "timeoutMs"
      )
      SELECT
        u.*,
        e.event_type AS "eventType",
        e.occurred_at AS "occurredAt",
        e.payload AS "eventPayload",
        ep.url AS "endpointUrl",
        ep.encrypted_secret AS "encryptedSecret"
      FROM updated u
      JOIN events e ON e.id = u."eventId"
      JOIN endpoints ep ON ep.id = u."endpointId"
    `);

    const row = rows[0] as Claimed | undefined;
    if (!row) return null;
    // Just dead-lettered: look at the next due row straight away
    if (row.status !== 'dead_lettered') return row;
  }
}

async function send(key: string, d: Claimed, allowPrivate: boolean): Promise<Result> {
  const body = JSON.stringify({
    id: d.eventId, type: d.eventType,
    occurredAt: new Date(d.occurredAt).toISOString(), data: d.eventPayload,
  });
  const timestamp = Math.floor(Date.now() / 1000);
  return postWebhook(d.endpointUrl, {
    'content-type': 'application/json',
    'x-hookrelay-delivery': d.id,
    'x-hookrelay-timestamp': String(timestamp),
    'x-hookrelay-signature': sign(decryptSecret(d.encryptedSecret, key), timestamp, body),
  }, body, d.timeoutMs, allowPrivate);
}

export async function deliver(db: NodePgDatabase, key: string, d: Claimed,
  config: RetryConfig & { allowPrivate: boolean },
) {
  const startedAt = new Date();
  let result: Result = { statusCode: null, retryAfter: null };
  let errorCode: string | null = null;
  try {
    result = await send(key, d, config.allowPrivate);
  } catch (err) {
    errorCode = isBlocked(err) ? 'BLOCKED_DESTINATION'
      : (err as Error).name === 'TimeoutError' ? 'timeout' : 'request_failed';
  }
  const finishedAt = new Date();
  const { statusCode } = result;
  const attemptNumber = d.attemptsCount;
  const { status, delayMs } = errorCode === 'BLOCKED_DESTINATION'
    ? { status: 'dead_lettered' as const, delayMs: 0 } // never retried
    : decide(result, d.runAttempts, config, finishedAt.getTime(), Math.random());

  const { rows } = await db.execute(sql`
    WITH updated AS (
      UPDATE deliveries SET status = ${status},
        next_attempt_at = now() + make_interval(secs => ${delayMs / 1000}),
        lock_token = NULL, locked_until = NULL, updated_at = now()
      WHERE id = ${d.id} AND lock_token = ${d.lockToken} RETURNING id
    ),
    attempt AS (
      INSERT INTO delivery_attempts (delivery_id, attempt_number, started_at, finished_at,
        status_code, error_code, response_excerpt, duration_ms, outcome)
      SELECT u.id, ${attemptNumber}, ${startedAt.toISOString()}::timestamptz,
        ${finishedAt.toISOString()}::timestamptz, ${statusCode}, ${errorCode}, ${result.excerpt || null},
        ${finishedAt.getTime() - startedAt.getTime()}, ${classify(statusCode) === 'success' ? 'success' : 'failure'}
      FROM updated u
    )
    SELECT id FROM updated
  `);
  return rows.length === 0 ? ('stale' as const) : status;
}
