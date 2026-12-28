import pg from 'pg';

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 2000,
    idleTimeoutMillis: 30_000,
    query_timeout: 5000,
  });
  // An idle client can fail (e.g. Postgres restarts). Without this, Node crashes.
  pool.on('error', (err) => console.error('idle postgres client error', err.message));
  return pool;
}
