import { createServer } from 'node:http';
import { verify } from '../src/modules/security/crypto.js';

// mode: a status code, "hang" (never answer), "slow" (200 after 3 s)
// or "recover" (500 for 30 s after the first request, then 200)
export function createReceiver(secret: string, mode: string | (() => string), log: (line: string) => void = () => {}) {
  let firstAt = 0;
  return createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const valid = verify(
        secret,
        Number(req.headers['x-hookrelay-timestamp']),
        body,
        String(req.headers['x-hookrelay-signature']),
      );
      log(`signatureValid=${valid} body=${body}`);
      let current = typeof mode === 'function' ? mode() : mode;
      firstAt ||= Date.now();
      if (current === 'recover') current = Date.now() - firstAt < 30_000 ? '500' : '200';
      if (current === 'hang') return;
      const status = !valid ? 401 : current === 'slow' ? 200 : Number(current);
      const headers: Record<string, string> = {};
      if (status === 429) headers['retry-after'] = '120';
      if (status === 302) headers.location = 'http://169.254.169.254/';
      setTimeout(() => res.writeHead(status, headers).end(`receiver replied ${status}`), current === 'slow' ? 3000 : 0);
    });
  });
}
