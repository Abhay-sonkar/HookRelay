import { sql } from 'drizzle-orm';
import {
  pgTable, uuid, text, timestamp, jsonb, integer,
  uniqueIndex, index, unique, check, foreignKey,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () => uuid('tenant_id').notNull().references(() => tenants.id);
const createdAt = () => tz('created_at').notNull().defaultNow();

export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const apiKeys = pgTable('api_keys', {
  id: id(),
  tenantId: tenantId(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull(),
  lastUsedAt: tz('last_used_at'),
  revokedAt: tz('revoked_at'),
  createdAt: createdAt(),
}, (t) => [index('api_keys_prefix_idx').on(t.keyPrefix)]);

export const endpoints = pgTable('endpoints', {
  id: id(),
  tenantId: tenantId(),
  url: text('url').notNull(),
  status: text('status').notNull().default('active'),
  eventTypes: text('event_types').array().notNull().default(sql`'{}'`),
  encryptedSecret: text('encrypted_secret').notNull(),
  timeoutMs: integer('timeout_ms').notNull().default(10000),
  createdAt: createdAt(),
  updatedAt: tz('updated_at').notNull().defaultNow(),
}, (t) => [
  unique('endpoints_tenant_id_uq').on(t.tenantId, t.id),
  index('endpoints_tenant_status_idx').on(t.tenantId, t.status),
  check('endpoints_timeout_positive', sql`${t.timeoutMs} > 0`),
  check('endpoints_status_valid', sql`${t.status} IN ('active','paused')`),
]);

export const events = pgTable('events', {
  id: id(),
  tenantId: tenantId(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  payloadHash: text('payload_hash').notNull(),
  idempotencyKey: text('idempotency_key'),
  occurredAt: tz('occurred_at').notNull(),
  receivedAt: tz('received_at').notNull().defaultNow(),
}, (t) => [
  unique('events_tenant_id_uq').on(t.tenantId, t.id),
  // NULL keys never conflict in Postgres, which is what we want
  uniqueIndex('events_tenant_idem_uq').on(t.tenantId, t.idempotencyKey),
  index('events_tenant_received_idx').on(t.tenantId, t.receivedAt.desc(), t.id.desc()),
]);

export const outboxMessages = pgTable('outbox_messages', {
  id: id(),
  tenantId: tenantId(),
  eventId: uuid('event_id').notNull().unique(),
  createdAt: createdAt(),
  publishedAt: tz('published_at'),
}, (t) => [
  foreignKey({
    name: 'outbox_event_same_tenant_fk',
    columns: [t.tenantId, t.eventId],
    foreignColumns: [events.tenantId, events.id],
  }),
  index('outbox_unpublished_idx').on(t.createdAt).where(sql`${t.publishedAt} IS NULL`),
]);

export const deliveries = pgTable('deliveries', {
  id: id(),
  tenantId: tenantId(),
  eventId: uuid('event_id').notNull(),
  endpointId: uuid('endpoint_id').notNull(),
  status: text('status').notNull().default('queued'),
  nextAttemptAt: tz('next_attempt_at').notNull().defaultNow(),
  attemptsCount: integer('attempts_count').notNull().default(0),
  runAttempts: integer('run_attempts').notNull().default(0), // resets on replay
  lockedUntil: tz('locked_until'),
  lockToken: uuid('lock_token'),
  endpointUrl: text('endpoint_url').notNull(), // snapshot at fan-out time
  timeoutMs: integer('timeout_ms').notNull(), // snapshot at fan-out time
  createdAt: createdAt(),
  updatedAt: tz('updated_at').notNull().defaultNow(),
}, (t) => [
  // Composite keys: a delivery cannot mix two tenants' data
  foreignKey({
    name: 'deliveries_event_same_tenant_fk',
    columns: [t.tenantId, t.eventId],
    foreignColumns: [events.tenantId, events.id],
  }),
  foreignKey({
    name: 'deliveries_endpoint_same_tenant_fk',
    columns: [t.tenantId, t.endpointId],
    foreignColumns: [endpoints.tenantId, endpoints.id],
  }),
  uniqueIndex('deliveries_event_endpoint_uq').on(t.eventId, t.endpointId),
  index('deliveries_due_idx').on(t.nextAttemptAt)
    .where(sql`${t.status} IN ('queued','retry_scheduled')`),
  index('deliveries_lease_idx').on(t.lockedUntil).where(sql`${t.status} = 'processing'`),
  index('deliveries_tenant_created_idx').on(t.tenantId, t.createdAt.desc(), t.id.desc()),
  check('deliveries_attempts_nonneg', sql`${t.attemptsCount} >= 0`),
  check('deliveries_status_valid', sql`${t.status} IN
    ('queued','processing','retry_scheduled','delivered','dead_lettered','cancelled')`),
]);

export const deliveryAttempts = pgTable('delivery_attempts', {
  id: id(),
  deliveryId: uuid('delivery_id').notNull().references(() => deliveries.id),
  attemptNumber: integer('attempt_number').notNull(),
  startedAt: tz('started_at').notNull(),
  finishedAt: tz('finished_at'),
  statusCode: integer('status_code'),
  errorCode: text('error_code'),
  responseExcerpt: text('response_excerpt'),
  durationMs: integer('duration_ms'),
  outcome: text('outcome').notNull(),
}, (t) => [
  uniqueIndex('attempts_delivery_num_uq').on(t.deliveryId, t.attemptNumber),
]);
