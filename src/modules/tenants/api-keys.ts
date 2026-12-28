import { createHash, randomBytes } from 'node:crypto';

export function generateApiKey() {
  const rawKey = `hr_live_${randomBytes(32).toString('hex')}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 12),
    keyHash: createHash('sha256').update(rawKey).digest('hex'),
  };
}
