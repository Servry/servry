// SPDX-License-Identifier: AGPL-3.0-or-later
// `cli.ts backup <file>` (T16): a consistent copy of a SQLite database, also while it is open, that Servry can
// start from after a restore.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEM_SUBJECT } from '@servry/core';
import { createPlatform } from '../src/app.ts';

const cli = resolve(dirname(fileURLToPath(import.meta.url)), '../src/cli.ts');
const run = (args: string[], env: Record<string, string>, cwd: string) => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, env: { ...process.env, SERVRY_DB_URL: '', SERVRY_MODULES: '', ...env }, encoding: 'utf8', timeout: 30_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

test('backup copies an open SQLite database; the copy restores every record', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'servry.db');
  const p = await createPlatform({ db });
  const user = await p.records.create(SYSTEM_SUBJECT, 'user', { name: 'Fictional Agent', email: 'agent@example.org', kind: 'staff', roles: ['agent'], active: true });

  // Taken while the platform still has the database open (WAL mode).
  const r = run(['backup', 'copy.db'], { SERVRY_DB: db }, dir);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Backup written: .*copy\.db/);
  await p.records.update(SYSTEM_SUBJECT, 'user', String(user.id), { name: 'Changed after the backup' });
  await p.close();

  // Restore: Servry stopped, the copy replaces the database file.
  for (const suffix of ['', '-wal', '-shm']) rmSync(db + suffix, { force: true });
  copyFileSync(join(dir, 'copy.db'), db);
  const restored = await createPlatform({ db });
  try {
    const row = await restored.records.get(SYSTEM_SUBJECT, 'user', String(user.id));
    assert.equal(row?.name, 'Fictional Agent');
  } finally {
    await restored.close();
  }

  const again = run(['backup', 'copy.db'], { SERVRY_DB: db }, dir);
  assert.equal(again.code, 1);
  assert.match(again.out, /already exists/);
});

test('backup refuses a missing database and PostgreSQL or MySQL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-backup-'));
  try {
    const missing = run(['backup', 'copy.db'], { SERVRY_DB: join(dir, 'nothing.db') }, dir);
    assert.equal(missing.code, 1);
    assert.match(missing.out, /No SQLite database/);
    assert.ok(!existsSync(join(dir, 'nothing.db')), 'the backup creates no database');
    const pg = run(['backup', 'copy.db'], { SERVRY_DB_URL: 'postgres://servry@db.example.org/servry', SERVRY_DB_PASSWORD: 'fictional' }, dir);
    assert.equal(pg.code, 1);
    assert.match(pg.out, /only copies a SQLite database/);
    assert.equal(run(['backup'], {}, dir).code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
