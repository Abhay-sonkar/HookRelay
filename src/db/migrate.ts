import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createPool } from './client.js';

const pool = createPool(loadEnv().DATABASE_URL);
await migrate(drizzle(pool), { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
await pool.end();
console.log('migrations applied');
