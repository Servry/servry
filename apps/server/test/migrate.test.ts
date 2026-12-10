// SPDX-License-Identifier: AGPL-3.0-or-later
// The migration registry from the outside (T29): `main.ts migrate-status` and the server refusing to start on a
// database that is newer than the code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVRY_VERSION } from '@servry/core';
import { createPlatform, loadModules } from '../src/app.ts';
import { testDbEnv, testDbKind } from '../../../packages/core/test/helpers/db.ts';

const main = resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.ts');

function run(args: string[], env: Record<string, string>) {
  const r = spawnSync(process.execPath, [main, ...args], {
    env: { ...process.env, SERVRY_DEV: '', SERVRY_SEED: '', SERVRY_EVENTS_SINK: '', SERVRY_MODULES: '', PORT: '0', SERVRY_OPS_PORT: 'off', SERVRY_LOG_LEVEL: 'info', ...env },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

async function setup(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), 'servry-migrate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = await testDbEnv(dir);
  const p = await createPlatform({ db: target.db, dbOptions: target.dbOptions });
  await p.close();
  return target;
}

async function onStore(target: { db: string; dbOptions: object }, fn: (run: (sql: string, params?: string[]) => Promise<unknown>) => Promise<void>) {
  const { Store } = await import('@servry/core');
  const s = Store.open(target.db, target.dbOptions);
  try {
    await fn((sql, params) => s.run(sql, params));
  } finally {
    await s.close();
  }
}

test('migrate-status lists the modules, the schema_version and whether Servry can start', async (t) => {
  const target = await setup(t);
  const text = run(['migrate-status'], target.env);
  assert.equal(text.code, 0, text.out);
  assert.match(text.out, new RegExp(`^Servry ${SERVRY_VERSION.replace(/\./g, '\\.')}$`, 'm'));
  assert.match(text.out, new RegExp(`schema_version: ${SERVRY_VERSION.replace(/\./g, '\\.')}`));
  // Core has migrations of its own (0001 since T30); every module is listed with its applied migrations or none.
  assert.match(text.out, /^core\n  applied  0001 user-actor-type/m);
  for (const { name: m } of await loadModules()) assert.match(text.out, new RegExp(`^${m}\\n  (\\(no migrations\\)|applied )`, 'm'));
  assert.match(text.out, /Servry can start; the database is up to date\./);

  const json = run(['migrate-status', '--json'], target.env);
  assert.equal(json.code, 0, json.out);
  const status = JSON.parse(json.stdout) as { version: string; schemaVersion: string; problems: string[]; modules: { name: string }[] };
  assert.equal(status.schemaVersion, SERVRY_VERSION);
  assert.deepEqual(status.problems, []);
  assert.deepEqual(status.modules.map((m) => m.name), (await loadModules()).map((m) => m.name));
});

test('The server refuses a newer database with a clear message and a non-zero exit code', async (t) => {
  const target = await setup(t);
  await onStore(target, async (sql) => {
    await sql(`UPDATE "_servry_meta" SET "value" = '99.1.0' WHERE "key" = 'schema_version'`);
    await sql(
      `INSERT INTO "_servry_migration" ("module", "number", "name", "checksum", "applied_at", "servry_version") VALUES ('core', 99, 'from-the-future', 'abc', '2030-01-01T00:00:00.000Z', '99.1.0')`,
    );
  });

  const status = run(['migrate-status'], target.env);
  assert.equal(status.code, 1, status.out);
  assert.match(status.out, /applied  0099 from-the-future .*UNKNOWN TO THIS VERSION/);
  assert.match(status.out, /Servry would refuse to start on this database:/);

  const server = run([], target.env);
  assert.equal(server.code, 1, server.out);
  assert.match(server.out, /Servry cannot start on this database/);
  assert.match(server.out, /Migration core 0099 \(from-the-future\) was applied by Servry 99\.1\.0/);
  assert.match(server.out, /Start Servry 99\.1 or later, or restore the backup made before the upgrade/);
  assert.doesNotMatch(server.out, /is running at/, 'the server did not start listening');
});

test('migrate-status does not create a missing SQLite database', { skip: testDbKind() !== 'sqlite' }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-migrate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'missing.db');
  const r = run(['migrate-status'], { SERVRY_DB: db, SERVRY_DB_URL: '' });
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /No SQLite database at/);
  assert.equal(existsSync(db), false);
});

test('migrate-status leaves an existing SQLite database unchanged, including its journal mode', { skip: testDbKind() !== 'sqlite' }, async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { createHash } = await import('node:crypto');
  const { readFileSync, readdirSync } = await import('node:fs');
  const target = await setup(t);
  // The server uses WAL; switch this database to the rollback journal so that a change would show.
  const db = new DatabaseSync(target.db);
  db.exec('PRAGMA journal_mode = DELETE');
  db.close();
  const dir = dirname(target.db);
  const files = () => readdirSync(dir).sort();
  const hash = () => createHash('sha256').update(readFileSync(target.db)).digest('hex');
  const before = { files: files(), hash: hash() };

  const r = run(['migrate-status'], target.env);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(files(), before.files, 'no -wal or -shm file appeared');
  assert.equal(hash(), before.hash, 'the database file is byte for byte the same');
  const check = new DatabaseSync(target.db, { readOnly: true });
  assert.equal((check.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'delete');
  check.close();
});

test('A refused start leaves the SQLite file byte for byte unchanged, including its journal mode', { skip: testDbKind() !== 'sqlite' }, async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { createHash } = await import('node:crypto');
  const { readFileSync, readdirSync } = await import('node:fs');
  const target = await setup(t);
  const db = new DatabaseSync(target.db);
  db.exec(`UPDATE "_servry_meta" SET "value" = '99.0.0' WHERE "key" = 'schema_version'`);
  db.exec('PRAGMA journal_mode = DELETE');
  db.close();
  const dir = dirname(target.db);
  const files = () => readdirSync(dir).sort();
  const hash = () => createHash('sha256').update(readFileSync(target.db)).digest('hex');
  const before = { files: files(), hash: hash() };

  await assert.rejects(createPlatform({ db: target.db, dbOptions: target.dbOptions }), /migrated by Servry 99\.0\.0/);
  const server = run([], target.env);
  assert.equal(server.code, 1, server.out);

  assert.deepEqual(files(), before.files, 'no -wal or -shm file appeared');
  assert.equal(hash(), before.hash, 'the database file is byte for byte the same');
  const check = new DatabaseSync(target.db, { readOnly: true });
  assert.equal((check.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'delete');
  check.close();
});

test('An accepted SQLite database is switched to WAL', { skip: testDbKind() !== 'sqlite' }, async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const target = await setup(t);
  const check = new DatabaseSync(target.db, { readOnly: true });
  assert.equal((check.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal');
  check.close();
});
