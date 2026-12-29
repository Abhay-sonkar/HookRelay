import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { deliveries, deliveryAttempts, endpoints, events } from '../db/schema.js';
import { classify, decide, type Result, type RetryConfig } from '../modules/deliveries/retry.js';
import { postWebhook } from '../modules/security/http-client.js';
import { isBlocked } from '../modules/security/ssrf.js';
import { decryptSecret, sign } from '../modules/security/crypto.js';

const after = (seconds: number) => sql`now() + make_interval(secs => ${seconds})`;

// Short transaction: pick one due delivery and lease it
export function claim(db: NodePgDatabase, maxAttempts = 8) {
  return db.transaction(async (tx) => {
    const [due] = await tx.select().from(deliveries)
      .where(and(
        // For a processing row, nextAttemptAt is the time its lease expires
        inArray(deliveries.status, ['queued', 'retry_scheduled', 'processing']),
        lte(deliveries.nextAttemptAt, sql`now()`),
        // Paused endpoints keep their deliveries waiting
        sql`EXISTS (SELECT 1 FROM ${endpoints} WHERE ${endpoints.id} = ${deliveries.endpointId}
          AND ${endpoints.status} = 'active')`,
      ))
      .orderBy(asc(deliveries.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!due) return null;

    // The lease expired on the last allowed attempt: stop retrying
    if (due.status === 'processing' && due.runAttempts >= maxAttempts) {
      await tx.update(deliveries)
        .set({ status: 'dead_lettered', lockToken: null, lockedUntil: null, updatedAt: sql`now()` })
        .where(eq(deliveries.id, due.id));
      return null;
    }

    const lease = after(Math.ceil(due.timeoutMs / 1000) + 30);
    const [leased] = await tx.update(deliveries).set({
      status: 'processing',
      lockToken: randomUUID(),
      lockedUntil: lease,
      nextAttemptAt: lease,
      // Counted before sending, so a crash still uses up an attempt
      attemptsCount: sql`${deliveries.attemptsCount} + 1`,
      runAttempts: sql`${deliveries.runAttempts} + 1`,
      updatedAt: sql`now()`,
    }).where(eq(deliveries.id, due.id)).returning();
    return leased!;
  });
}

type Claimed = NonNullable<Awaited<ReturnType<typeof claim>>>;

async function send(
  db: NodePgDatabase, key: string, d: Claimed, allowPrivate: boolean,
): Promise<Result> {
  const [event] = await db.select().from(events).where(eq(events.id, d.eventId));
  const [endpoint] = await db.select().from(endpoints).where(eq(endpoints.id, d.endpointId));
  const body = JSON.stringify({
    id: event!.id, type: event!.eventType, occurredAt: event!.occurredAt, data: event!.payload,
  });
  const timestamp = Math.floor(Date.now() / 1000);
  // Current URL, so a replay reaches the fixed address
  return postWebhook(endpoint!.url, {
    'content-type': 'application/json',
    'x-hookrelay-delivery': d.id,
    'x-hookrelay-timestamp': String(timestamp),
    'x-hookrelay-signature': sign(decryptSecret(endpoint!.encryptedSecret, key), timestamp, body),
  }, body, d.timeoutMs, allowPrivate);
}

export async function deliver(db: NodePgDatabase, key: string, d: Claimed,
  config: RetryConfig & { allowPrivate: boolean },
) {
  const startedAt = new Date();
  let result: Result = { statusCode: null, retryAfter: null };
  let errorCode: string | null = null;
  try {
    result = await send(db, key, d, config.allowPrivate);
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

  return db.transaction(async (tx) => {
    const updated = await tx.update(deliveries).set({
      status,
      nextAttemptAt: after(delayMs / 1000),
      lockToken: null,
      lockedUntil: null,
      updatedAt: sql`now()`,
    }).where(and(eq(deliveries.id, d.id), eq(deliveries.lockToken, d.lockToken!)))
      .returning({ id: deliveries.id });
    if (updated.length === 0) return 'stale' as const; // another worker owns it now

    await tx.insert(deliveryAttempts).values({
      deliveryId: d.id, attemptNumber, startedAt, finishedAt, statusCode, errorCode,
      responseExcerpt: result.excerpt || null,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      outcome: classify(statusCode) === 'success' ? 'success' : 'failure',
    });
    return status;
  });
}
