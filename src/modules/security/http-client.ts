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
  // Keep a short excerpt for debugging. A broken body must not undo a received status.
  let excerpt = '';
  try {
    for await (const chunk of response.body) {
      excerpt += String(chunk);
      if (excerpt.length >= 500) break;
    }
  } catch { /* status already received */ }
  const retryAfter = response.headers['retry-after'];
  return {
    statusCode: response.statusCode,
    excerpt: excerpt.slice(0, 500).replaceAll('\0', ''), // Postgres text rejects NUL
    retryAfter: typeof retryAfter === 'string' ? retryAfter : null,
  };
}
