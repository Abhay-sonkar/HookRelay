import { Agent, request } from 'undici';
import { BlockedDestination, checkUrl, guardedLookup } from './ssrf.js';

const guarded = new Agent({ connect: { lookup: guardedLookup() } });
const open = new Agent(); // local development only

// undici's request() does not follow redirects
export async function postWebhook(
  url: string, headers: Record<string, string>, body: string,
  timeoutMs: number, allowPrivate: boolean,
) {
  // IP literals skip DNS lookup, so they must be checked here
  const problem = checkUrl(url, allowPrivate);
  if (problem) throw new BlockedDestination(problem);
  const response = await request(url, {
    method: 'POST', headers, body,
    dispatcher: allowPrivate ? open : guarded,
    signal: AbortSignal.timeout(timeoutMs),
  });
  await response.body.dump();
  const retryAfter = response.headers['retry-after'];
  return {
    statusCode: response.statusCode,
    retryAfter: typeof retryAfter === 'string' ? retryAfter : null,
  };
}
