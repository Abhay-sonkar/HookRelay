import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const v4Blocked = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) v4Blocked.addSubnet(ip, bits, 'ipv4');

// IPv6: allow only global unicast, then remove special ranges inside it
const v6Global = new BlockList();
v6Global.addSubnet('2000::', 3, 'ipv6');
const v6Special = new BlockList();
for (const [ip, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) v6Special.addSubnet(ip, bits, 'ipv6');

export function isPublicIp(ip: string): boolean {
  if (isIP(ip) === 4) return !v4Blocked.check(ip, 'ipv4');
  if (isIP(ip) === 6) return v6Global.check(ip, 'ipv6') && !v6Special.check(ip, 'ipv6');
  return false;
}

// Returns why a URL is unsafe, or null if it may be used
export function checkUrl(raw: string, allowPrivate = false): string | null {
  let url: URL;
  try {
    url = new URL(raw); // also turns 2130706433 and 127.1 into 127.0.0.1
  } catch {
    return 'not a valid URL';
  }
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) return 'must use https';
  if (url.username || url.password || url.hash) return 'no credentials or fragments';
  if (allowPrivate) return null;
  if (!['', '8443'].includes(url.port)) return 'port not allowed';
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host)) return isPublicIp(host) ? null : 'address is not public';
  if (!host.includes('.') || /\.(localhost|local|internal)$/.test(host)) return 'hostname is not public';
  return null;
}

export class BlockedDestination extends Error {
  code = 'BLOCKED_DESTINATION';
}

type Resolve = (
  host: string, options: { all: true },
  callback: (err: Error | null, addresses: LookupAddress[]) => void,
) => void;

// Used by the socket itself: what is validated here is exactly what gets connected to
export function guardedLookup(resolve: Resolve = dnsLookup): LookupFunction {
  return (host, options, callback) => {
    resolve(host, { all: true }, (err, addresses) => {
      if (err) return callback(err, '', 4);
      if (addresses.length === 0 || !addresses.every((a) => isPublicIp(a.address))) {
        return callback(new BlockedDestination(`blocked address for ${host}`), '', 4);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

export function isBlocked(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === 'BLOCKED_DESTINATION') return true;
  }
  return false;
}
