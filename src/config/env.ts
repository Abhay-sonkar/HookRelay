import { z } from 'zod';

const schema = z.object({
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  DELIVERY_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(1),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  METRICS_TOKEN: z.string().min(16).or(z.literal('').transform(() => undefined)).optional(),
  ALLOW_PRIVATE_DESTINATIONS: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  MAX_ENDPOINTS_PER_TENANT: z.coerce.number().int().min(1).default(20),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  ENDPOINT_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters'),
  DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(8),
  DELIVERY_RETRY_BASE_MS: z.coerce.number().int().min(0).default(1000),
  DELIVERY_RETRY_CAP_MS: z.coerce.number().int().min(0).default(300_000),
  DELIVERY_RETRY_AFTER_CAP_MS: z.coerce.number().int().min(0).default(3_600_000),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  if (result.data.ALLOW_PRIVATE_DESTINATIONS && result.data.NODE_ENV === 'production') {
    throw new Error('ALLOW_PRIVATE_DESTINATIONS cannot be true in production');
  }
  return result.data;
}
