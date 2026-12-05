// SPDX-License-Identifier: AGPL-3.0-or-later
// Test database per test. SERVRY_TEST_DB chooses the database (see scripts/test-db/):
//   (unset) or sqlite  a new in-memory SQLite database
//   postgres           a new, empty schema in the server of SERVRY_TEST_POSTGRES_URL (password in PGPASSWORD)
//   mysql              a new, empty database in the server of SERVRY_TEST_MYSQL_URL (password in MYSQL_PWD)
// The optional CA file is in SERVRY_TEST_POSTGRES_CA or SERVRY_TEST_MYSQL_CA. Schemas and databases created here
// are dropped when the test file ends.

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { after } from 'node:test';
import { Store, type DbOptions } from '../../src/db.ts';

export interface TestDb {
  db: string;
  dbOptions: DbOptions;
}

export const testDbKind = (): 'sqlite' | 'postgres' | 'mysql' => {
  const kind = process.env.SERVRY_TEST_DB || 'sqlite';
  if (kind !== 'sqlite' && kind !== 'postgres' && kind !== 'mysql') throw new Error(`Unknown SERVRY_TEST_DB '${kind}'`);
  return kind;
};

interface Server {
  url: string;
  options: DbOptions;
  admin: Store;
  created: string[];
}

let server: Server | undefined;

function connect(kind: 'postgres' | 'mysql'): Server {
  if (server) return server;
  const url = kind === 'postgres' ? process.env.SERVRY_TEST_POSTGRES_URL : process.env.SERVRY_TEST_MYSQL_URL;
  if (!url) throw new Error(`SERVRY_TEST_DB=${kind} needs SERVRY_TEST_${kind.toUpperCase()}_URL; see scripts/test-db/`);
  const caFile = kind === 'postgres' ? process.env.SERVRY_TEST_POSTGRES_CA : process.env.SERVRY_TEST_MYSQL_CA;
  const options: DbOptions = {
    password: kind === 'postgres' ? process.env.PGPASSWORD : process.env.MYSQL_PWD,
    ca: caFile ? readFileSync(caFile, 'utf8') : undefined,
    max: 5,
  };
  const s: Server = { url, options, admin: Store.open(url, { ...options, max: 1 }), created: [] };
  server = s;
  return s;
}

// Registered when this module loads, so the hook belongs to the test file as a whole and runs after its last test.
after(async () => {
  if (!server) return;
  const kind = testDbKind();
  for (const name of server.created) {
    await server.admin.exec(kind === 'postgres' ? `DROP SCHEMA IF EXISTS "${name}" CASCADE` : `DROP DATABASE IF EXISTS "${name}"`);
  }
  await server.admin.close();
});

/** A connection string and options for a new, empty database. */
export async function testDb(): Promise<TestDb> {
  const kind = testDbKind();
  if (kind === 'sqlite') return { db: ':memory:', dbOptions: {} };
  const s = connect(kind);
  const name = `t_${randomBytes(6).toString('hex')}`;
  const url = new URL(s.url);
  if (kind === 'postgres') {
    await s.admin.exec(`CREATE SCHEMA "${name}"`);
    url.searchParams.set('schema', name);
  } else {
    await s.admin.exec(`CREATE DATABASE "${name}" CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`);
    url.pathname = `/${name}`;
  }
  s.created.push(name);
  return { db: url.toString(), dbOptions: s.options };
}

/**
 * Like testDb(), but for a process that reads the database from the environment (the CLI). On SQLite it uses a
 * file in `dir` through the older SERVRY_DB variable, so that variable stays covered.
 */
export async function testDbEnv(dir: string): Promise<TestDb & { env: Record<string, string> }> {
  const kind = testDbKind();
  if (kind === 'sqlite') {
    const db = `${dir}/servry.db`;
    return { db, dbOptions: {}, env: { SERVRY_DB: db } };
  }
  const t = await testDb();
  const env: Record<string, string> = { SERVRY_DB_URL: t.db };
  if (t.dbOptions.password !== undefined) env.SERVRY_DB_PASSWORD = t.dbOptions.password;
  const caFile = kind === 'postgres' ? process.env.SERVRY_TEST_POSTGRES_CA : process.env.SERVRY_TEST_MYSQL_CA;
  if (caFile) env.SERVRY_DB_CA_FILE = caFile;
  return { ...t, env };
}
