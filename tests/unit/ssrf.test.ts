import { describe, expect, it } from 'vitest';
import { checkUrl, guardedLookup, isBlocked, isPublicIp } from '../../src/modules/security/ssrf.js';

describe('SSRF guard', () => {
  it.each([
    '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '2002:7f00:1::',
  ])('blocks %s', (ip) => expect(isPublicIp(ip)).toBe(false));

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows %s', (ip) =>
    expect(isPublicIp(ip)).toBe(true));

  it.each([
    'http://example.com', 'https://u:p@example.com', 'https://example.com:22', 'https://localhost',
    'https://db.internal', 'https://2130706433/', 'https://127.1/', 'https://[::1]/',
    'https://[::ffff:127.0.0.1]/',
  ])('rejects %s', (url) => expect(checkUrl(url)).not.toBeNull());

  it('accepts a normal https URL', () => {
    expect(checkUrl('https://example.com/hook')).toBeNull();
  });

  // A fake resolver plays the attacker's DNS server
  it.each([
    [['10.0.0.1']], [['8.8.8.8', '127.0.0.1']], [['169.254.169.254']],
  ])('refuses a name resolving to %j', (ips) => {
    const lookup = guardedLookup((_h, _o, done) =>
      done(null, ips.map((address) => ({ address, family: 4 }))));
    let error: unknown;
    lookup('evil.example', {}, (err) => { error = err; });
    expect(isBlocked(error)).toBe(true);
  });
});
