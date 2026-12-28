import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { deliveries, deliveryAttempts, endpoints, events } from '../db/schema.js';
import { classify, decide, type Result, type RetryConfig } from '../modules/deliveries/retry.js';
import { postWebhook } from '../modules/security/http-client.js';
import { isBlocked } from '../modules/security/ssrf.js';
import { decryptSecret, sign } from '../modules/security/crypto.js';

const after = (seconds: number) => sql`now() + make_interval(secs => ${seconds})`;

// Short transaction: pick one due delivery and lease it
export function claim(db: NodePgDatabase) {
  return db.transaction(async (tx) => {
    const [due] = await tx.select().from(deliveries)
      .where(or(
        and(inArray(deliveries.status, ['queued', 'retry_scheduled']), lte(deliveries.nextAttemptAt, sql`now()`)),
        and(eq(deliveries.status, 'processing'), lt(deliveries.lockedUntil, sql`now()`)),
      ))
      .orderBy(asc(deliveries.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!due) return null;

    const [leased] = await tx.update(deliveries).set({
      status: 'processing',
      lockToken: randomUUID(),
      lockedUntil: after(Math.ceil(due.timeoutMs / 1000) + 30),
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
  return postWebhook(d.endpointUrl, {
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
  const attemptNumber = d.attemptsCount + 1;
  const { status, delayMs } = errorCode === 'BLOCKED_DESTINATION'
    ? { status: 'dead_lettered' as const, delayMs: 0 } // never retried
    : decide(result, d.runAttempts + 1, config, finishedAt.getTime(), Math.random());

  return db.transaction(async (tx) => {
    const updated = await tx.update(deliveries).set({
      status,
      attemptsCount: attemptNumber,
      runAttempts: d.runAttempts + 1,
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
