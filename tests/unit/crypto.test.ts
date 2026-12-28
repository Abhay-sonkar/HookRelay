import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, sign, verify } from '../../src/modules/security/crypto.js';

const key = 'a'.repeat(64);

describe('crypto', () => {
  it('round-trips a secret', () => {
    expect(decryptSecret(encryptSecret('s', key), key)).toBe('s');
  });
  it('refuses the wrong key', () => {
    expect(() => decryptSecret(encryptSecret('s', key), 'b'.repeat(64))).toThrow();
  });
  it('rejects a changed body or an old timestamp', () => {
    const sig = sign('s', 1000, '{"a":1}');
    expect(verify('s', 1000, '{"a":1}', sig, 1000)).toBe(true);
    expect(verify('s', 1000, '{"a": 1}', sig, 1000)).toBe(false);
    expect(verify('s', 1000, '{"a":1}', sig, 2000)).toBe(false);
  });
});
