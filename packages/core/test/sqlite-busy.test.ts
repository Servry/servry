// SPDX-License-Identifier: AGPL-3.0-or-later
// A second process writing to the same SQLite file (for example `cli.ts create-admin` next to a running server)
// must wait for the write lock instead of failing with "database is locked".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { SqliteDriver } from '../src/index.ts';

// The other process: takes the write lock, signals, holds it for 300 ms, then commits.
const OTHER = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData);
db.exec('PRAGMA busy_timeout = 5000');
db.exec('BEGIN IMMEDIATE');
db.exec('INSERT INTO t VALUES (1)');
parentPort.postMessage('locked');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
db.exec('COMMIT');
db.close();
`;

test('a transaction waits for a write lock held by another connection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-busy-'));
  const file = join(dir, 'servry.db');
  try {
    const driver = new SqliteDriver(file);
    await driver.prepareForWrites();
    const setup = await driver.acquire();
    await setup.query('CREATE TABLE t (x INTEGER)');
    setup.release();

    const worker = new Worker(OTHER, { eval: true, workerData: file });
    const done = new Promise((resolve, reject) => { worker.on('exit', resolve); worker.on('error', reject); });
    await new Promise((resolve) => worker.once('message', resolve));

    // The usual shape of a Store transaction: BEGIN, read, then write.
    const conn = await driver.acquire();
    try {
      await conn.query('BEGIN');
      await conn.query('SELECT count(*) AS n FROM t');
      await conn.query('INSERT INTO t VALUES (2)');
      await conn.query('COMMIT');
    } finally {
      conn.release();
    }
    await done;

    const check = await driver.acquire();
    assert.deepEqual((await check.query('SELECT x FROM t ORDER BY x')).rows.map((r) => r.x), [1, 2]);
    check.release();
    await driver.close();

    // A read-only driver keeps a plain BEGIN: it never writes.
    const ro = new SqliteDriver(file, { readOnly: true });
    const r = await ro.acquire();
    await r.query('BEGIN');
    assert.equal((await r.query('SELECT count(*) AS n FROM t')).rows[0].n, 2);
    await r.query('COMMIT');
    r.release();
    await ro.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
