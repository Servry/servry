// SPDX-License-Identifier: AGPL-3.0-or-later
// Several Servry processes on one database (T05): the outbox lease lets one process deliver at a time, another
// takes over when it stops or its lease expires, and processes that start together migrate one at a time.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { CloudEvent, EventSink, Migration, ServryModule } from '../src/index.ts';
import { EventDispatcher, Lease, Platform, SYSTEM_SUBJECT, Store, coreModule, migrationChecksum } from '../src/index.ts';
import { testDb, testDbKind, type TestDb } from './helpers/db.ts';

/** One database that several platforms open: a SQLite file, or the test database of SERVRY_TEST_DB. */
async function sharedDb(t: { after: (fn: () => void) => void }): Promise<TestDb> {
  if (testDbKind() !== 'sqlite') return testDb();
  const dir = mkdtempSync(join(tmpdir(), 'servry-replicas-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { db: join(dir, 'servry.db'), dbOptions: {} };
}

function sink() {
  const got: CloudEvent[] = [];
  const s: EventSink = {
    kind: 'test',
    target: 'test://sink',
    send: async (events) => {
      got.push(...events);
      return { delivered: events.length };
    },
  };
  return { sink: s, got };
}

test('only the lease holder delivers the outbox; another process takes over when it stops or its lease expires', async (t) => {
  const target = await sharedDb(t);
  let now = Date.parse('2026-12-06T10:00:00Z');
  const clock = () => new Date(now);
  const a = await Platform.create({ ...target, modules: [coreModule], clock, events: { enabled: true } });
  const b = await Platform.create({ ...target, modules: [coreModule], clock, events: { enabled: true } });
  t.after(async () => {
    await a.close();
    await b.close();
  });
  const sa = sink();
  const sb = sink();
  const da = new EventDispatcher(a, sa.sink, { leaseMs: 10_000, owner: 'replica-a' });
  const db = new EventDispatcher(b, sb.sink, { leaseMs: 10_000, owner: 'replica-b' });
  const user = (n: number) =>
    a.records.create(SYSTEM_SUBJECT, 'user', { name: `Fictional ${n}`, email: `user${n}@example.org`, kind: 'staff', roles: [], active: true });

  await user(1);
  assert.equal((await da.flush()).delivered, 1);
  assert.equal((await db.flush()).delivered, 0, 'b does not deliver while a holds the lease');
  await user(2);
  assert.equal((await db.flush()).delivered, 0);
  assert.equal((await da.flush()).delivered, 1);

  // a crashes: it stops renewing. Within the lease duration b still waits; after it, b takes over.
  await user(3);
  now += 9_000;
  assert.equal((await db.flush()).delivered, 0);
  now += 2_000;
  assert.equal((await db.flush()).delivered, 1);
  assert.equal((await da.flush()).delivered, 0, 'a no longer holds the lease');
  assert.deepEqual(
    [...sa.got, ...sb.got].map((e) => (e.data as { record: { name: string } }).record.name),
    ['Fictional 1', 'Fictional 2', 'Fictional 3'],
    'every event once, in order',
  );

  // b stops cleanly: it gives the lease up, so a takes over at once.
  await user(4);
  await db.stop();
  assert.equal((await da.flush()).delivered, 1);
  assert.equal(sa.got.at(-1)?.type, 'io.servry.user.created');
});

test('a lease is taken, renewed, refused to others and released', async (t) => {
  const target = await sharedDb(t);
  const p = await Platform.create({ ...target, modules: [coreModule] });
  t.after(() => p.close());
  let now = Date.parse('2026-12-06T10:00:00Z');
  const clock = () => new Date(now);
  const x = new Lease(p.store, 'test.job', { owner: 'x', durationMs: 5000, now: clock });
  const y = new Lease(p.store, 'test.job', { owner: 'y', durationMs: 5000, now: clock });
  assert.equal(await x.acquire(), true);
  assert.equal(await y.acquire(), false);
  now += 4000;
  assert.equal(await x.acquire(), true, 'renewed');
  now += 4000;
  assert.equal(await y.acquire(), false, 'the renewal moved the expiry');
  await x.release();
  assert.equal(await y.acquire(), true);
  assert.equal(x.isHeld, false);
  assert.equal(y.isHeld, true);
});

// SQLite has no database lock: one process writes to a SQLite file, and the chart refuses more than one replica.
test('processes that start together migrate one at a time and end with one schema', { skip: testDbKind() === 'sqlite' ? 'PostgreSQL and MySQL only' : false }, async (t) => {
  const target = await sharedDb(t);
  let running = 0;
  let overlap = false;
  const slow: Migration = {
    number: 1,
    name: 'slow-widgets',
    checksum: migrationChecksum('1:slow-widgets'),
    up: async (store) => {
      running++;
      if (running > 1) overlap = true;
      await new Promise((done) => setTimeout(done, 200));
      await store.exec(`UPDATE "widget" SET "name" = 'migrated'`);
      running--;
    },
  };
  const widgets: ServryModule = {
    name: 'widgets',
    label: 'Widgets',
    version: '0',
    dependsOn: ['core'],
    tables: [{ name: 'widget', label: 'Widgets', fields: [{ name: 'name', type: 'string' }] }],
    migrations: [slow],
  };
  const all = await Promise.all([1, 2, 3].map(() => Platform.create({ ...target, modules: [coreModule, widgets] })));
  for (const p of all) await p.close();
  assert.equal(overlap, false, 'no two migrations ran at the same time');
  const store = Store.open(target.db, target.dbOptions);
  try {
    const rows = await store.all(`SELECT "module", "number" FROM "_servry_migration" WHERE "module" = 'widgets'`);
    assert.equal(rows.length, 1, 'the migration is recorded once');
    const system = await store.all(`SELECT "id" FROM "user" WHERE "id" = 'system'`);
    assert.equal(system.length, 1, 'one system user');
  } finally {
    await store.close();
  }
});
