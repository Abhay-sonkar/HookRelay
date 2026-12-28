import { createServer } from 'node:http';
import { verify } from '../src/modules/security/crypto.js';

// mode: a status code such as 200, 500 or 429, or "hang" to never answer
export function createReceiver(secret: string, mode: string | (() => string), log: (line: string) => void = () => {}) {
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
      const current = typeof mode === 'function' ? mode() : mode;
      if (current === 'hang') return;
      const status = valid ? Number(current) : 401;
      res.writeHead(status, status === 429 ? { 'retry-after': '120' } : {}).end();
    });
  });
}
