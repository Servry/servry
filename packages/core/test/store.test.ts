// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests of the asynchronous storage layer: transactions, savepoints, retries and isolation of
// concurrent requests on the single SQLite connection.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ServryModule } from '../src/index.ts';
import { Platform, SYSTEM_SUBJECT, Store, coreModule, dbConfigFromEnv, dbKind, escapeLike, mysqlDialect, postgresDialect } from '../src/index.ts';
import { testDb, testDbKind } from './helpers/db.ts';

async function store(t: { after: (fn: () => Promise<void>) => void }): Promise<Store> {
  const { db, dbOptions } = await testDb();
  const s = Store.open(db, dbOptions);
  t.after(() => s.close());
  await s.exec(`CREATE TABLE "item" ("id" INTEGER PRIMARY KEY, "name" TEXT)`);
  return s;
}

const names = async (s: Store) => (await s.all(`SELECT "name" FROM "item" ORDER BY "id"`)).map((r) => String(r.name));

test('Concurrent transactions do not run inside each other', async (t) => {
  const s = await store(t);
  // SQLite has one connection, so everything waits in line; PostgreSQL and MySQL run transactions side by side
  // on separate connections, isolated from each other.
  const single = testDbKind() === 'sqlite';
  const order: string[] = [];
  const slow = s.transaction(async () => {
    order.push('a:begin');
    await s.run(`INSERT INTO "item" ("id", "name") VALUES (1, 'a')`);
    await sleep(20);
    order.push('a:end');
    throw new Error('rollback a');
  });
  // Started while the first transaction is still open: it must wait, and must not see or keep 'a'.
  const fast = s.transaction(async () => {
    order.push('b:begin');
    const seen = await names(s);
    await s.run(`INSERT INTO "item" ("id", "name") VALUES (2, 'b')`);
    order.push('b:end');
    return seen;
  });
  // A plain query outside any transaction waits as well (SQLite), or does not see uncommitted rows (others).
  const outside = names(s);
  await assert.rejects(slow, /rollback a/);
  assert.deepEqual(await fast, [], 'the second transaction did not see the uncommitted row');
  if (single) {
    assert.deepEqual(await outside, ['b'], 'a query outside a transaction waited in line and never saw the uncommitted row');
    assert.deepEqual(order, ['a:begin', 'a:end', 'b:begin', 'b:end']);
  } else {
    assert.ok(!(await outside).includes('a'), 'a query outside a transaction never saw the uncommitted row');
  }
  assert.deepEqual(await names(s), ['b']);
});

test('A failing nested transaction only rolls back its own part', async (t) => {
  const s = await store(t);
  await s.transaction(async () => {
    await s.run(`INSERT INTO "item" ("id", "name") VALUES (1, 'outer')`);
    await assert.rejects(
      s.transaction(async () => {
        await s.run(`INSERT INTO "item" ("id", "name") VALUES (2, 'inner')`);
        throw new Error('inner fails');
      }),
      /inner fails/,
    );
    await s.transaction(async () => {
      await s.run(`INSERT INTO "item" ("id", "name") VALUES (3, 'second inner')`);
      await assert.rejects(
        s.transaction(() => s.run(`INSERT INTO "item" ("id", "name") VALUES (3, 'duplicate')`)),
        // Unique violation: SQLite's message, PostgreSQL's SQLSTATE 23505 or MySQL's error 1062.
        /UNIQUE|23505|1062/,
      );
    });
    assert.ok(s.inTransaction());
  });
  assert.equal(s.inTransaction(), false);
  assert.deepEqual(await names(s), ['outer', 'second inner']);
});

test('Nested transactions started in parallel run one after another', async (t) => {
  const s = await store(t);
  await s.transaction(async () => {
    const results = await Promise.allSettled([
      s.transaction(async () => {
        await s.run(`INSERT INTO "item" ("id", "name") VALUES (1, 'one')`);
        await sleep(10);
        throw new Error('one fails');
      }),
      s.transaction(() => s.run(`INSERT INTO "item" ("id", "name") VALUES (2, 'two')`)),
    ]);
    assert.equal(results[0].status, 'rejected');
    assert.equal(results[1].status, 'fulfilled');
  });
  assert.deepEqual(await names(s), ['two']);
});

test('A failing nested transaction never rolls back a parent write issued alongside it', async (t) => {
  const s = await store(t);
  await s.transaction(async () => {
    // Parent write issued while the nested transaction is still running.
    const nested = s.transaction(async () => {
      await s.run(`INSERT INTO "item" ("id", "name") VALUES (2, 'inner')`);
      await sleep(10);
      throw new Error('inner fails');
    });
    await sleep(2); // the nested transaction has opened its savepoint and is waiting
    const during = s.run(`INSERT INTO "item" ("id", "name") VALUES (1, 'parent during')`);
    // And one issued before a second failing nested transaction.
    const before = s.run(`INSERT INTO "item" ("id", "name") VALUES (3, 'parent before')`);
    const second = s.transaction(async () => {
      await s.run(`INSERT INTO "item" ("id", "name") VALUES (4, 'inner 2')`);
      throw new Error('second fails');
    });
    await Promise.all([assert.rejects(nested, /inner fails/), during, before, assert.rejects(second, /second fails/)]);
  });
  assert.deepEqual(await names(s), ['parent during', 'parent before']);
});

test('Work a transaction started but did not await settles inside it, and later queries are refused', async (t) => {
  const s = await store(t);
  // Not awaited inside a nested transaction that fails: still rolled back with it.
  await s.transaction(async () => {
    await assert.rejects(
      s.transaction(async () => {
        void s.run(`INSERT INTO "item" ("id", "name") VALUES (1, 'unawaited')`);
        throw new Error('fails at once');
      }),
      /fails at once/,
    );
  });
  // Not awaited inside a transaction that succeeds: committed before the commit.
  await s.transaction(async () => {
    void s.run(`INSERT INTO "item" ("id", "name") VALUES (2, 'kept')`);
  });
  assert.deepEqual(await names(s), ['kept']);
  // A query that a timer issues after the transaction ended must not run on a released connection.
  let late: Promise<unknown> | undefined;
  await s.transaction(async () => {
    setTimeout(() => {
      late = s.run(`INSERT INTO "item" ("id", "name") VALUES (3, 'late')`);
      late.catch(() => undefined);
    }, 5);
  });
  await sleep(20);
  await assert.rejects(late!, /after its transaction ended/);
  assert.deepEqual(await names(s), ['kept']);
});

test('A retryable error is retried at the outermost level, at most 3 times', async (t) => {
  const s = await store(t);
  let attempts = 0;
  const result = await s.transaction(async () => {
    attempts++;
    await s.run(`INSERT INTO "item" ("id", "name") VALUES (?, 'try')`, [attempts]);
    if (attempts < 3) throw Object.assign(new Error('serialization failure'), { retryable: true });
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(attempts, 3);
  assert.deepEqual(await names(s), ['try'], 'the failed attempts were rolled back');

  attempts = 0;
  await assert.rejects(
    s.transaction(async () => {
      attempts++;
      throw Object.assign(new Error('deadlock'), { retryable: true });
    }),
    /deadlock/,
  );
  assert.equal(attempts, 4, 'one attempt plus three retries');

  attempts = 0;
  await assert.rejects(
    s.transaction(async () => {
      attempts++;
      throw new Error('not retryable');
    }),
  );
  assert.equal(attempts, 1);
});

test('Sequences count up per name, also under concurrent use', async (t) => {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule] });
  t.after(() => p.close());
  const values = await Promise.all(Array.from({ length: 10 }, () => p.store.nextSequence('demo')));
  assert.deepEqual(values.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(await p.store.nextSequence('other'), 1);
});

test('withoutEvents does not leak to a concurrent transaction', async (t) => {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule], events: { enabled: true } });
  t.after(() => p.close());
  const quiet = p.events.withoutEvents(() =>
    p.store.transaction(async () => {
      await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-quiet', name: 'Quiet' });
      await sleep(10);
    }),
  );
  const loud = p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-loud', name: 'Loud' });
  await Promise.all([quiet, loud]);
  const subjects = (await p.store.all(`SELECT "subject" FROM "_outbox" ORDER BY "seq"`)).map((r) => r.subject);
  assert.deepEqual(subjects, ['user/u-loud']);
});

test('Search escapes LIKE wildcards with ! so it works in every dialect', async (t) => {
  assert.equal(escapeLike('100%_a!b'), '100!%!_a!!b');
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule] });
  t.after(() => p.close());
  for (const name of ['50% korting', '50 procent', 'a_b', 'ab', 'x!y']) await p.records.create(SYSTEM_SUBJECT, 'group', { name });
  const search = async (q: string) =>
    (await p.records.list(SYSTEM_SUBJECT, 'group', { q })).rows.map((r) => String(r.name)).sort();
  assert.deepEqual(await search('50%'), ['50% korting']);
  assert.deepEqual(await search('a_b'), ['a_b']);
  assert.deepEqual(await search('X!Y'), ['x!y'], 'case-insensitive, and ! is literal');
});

test('Platform.create migrates the internal tables, including _lease', async (t) => {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule] });
  t.after(() => p.close());
  for (const table of ['_timeline', '_sequence', '_outbox', '_lease']) {
    const cols = await p.store.dialect.columns(p.store, table);
    assert.ok(cols.size > 0, `${table} exists`);
  }
  assert.deepEqual([...(await p.store.dialect.columns(p.store, '_lease'))].sort(), ['name', 'owner', 'until']);
});

test('Migration is idempotent on an existing database', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'servry-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = testDbKind() === 'sqlite' ? { db: join(dir, 'servry.db'), dbOptions: {} } : await testDb();
  const extra: ServryModule = { name: 'extra', label: 'Extra', version: '0', dependsOn: ['core'], extend: { group: [{ name: 'code', type: 'string' }] } };
  const first = await Platform.create({ ...target, modules: [coreModule] });
  await first.records.create(SYSTEM_SUBJECT, 'group', { id: 'g1', name: 'Eerste' });
  await first.close();
  const second = await Platform.create({ ...target, modules: [coreModule, extra] });
  t.after(() => second.close());
  await second.records.update(SYSTEM_SUBJECT, 'group', 'g1', { code: 'E1' });
  assert.equal((await second.records.load('group', 'g1'))!.code, 'E1');
});

test('The tests run on the database that SERVRY_TEST_DB names', async (t) => {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule] });
  t.after(() => p.close());
  assert.equal(p.store.dialect.name, testDbKind());
});

test('Text matches exactly in every database: case and trailing spaces count', async (t) => {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule] });
  t.after(() => p.close());
  for (const [id, name] of [['k', 'X1'], ['k ', 'X1 '], ['K', 'x1']]) await p.records.create(SYSTEM_SUBJECT, 'group', { id, name });
  assert.deepEqual((await p.records.find('group', { name: 'X1' })).map((g) => g.id), ['k']);
  assert.deepEqual((await p.records.find('group', { name: 'X1 ' })).map((g) => g.id), ['k ']);
  assert.equal((await p.records.load('group', 'k '))!.name, 'X1 ');
  assert.equal((await p.records.load('group', 'K'))!.name, 'x1');
  const sorted = (await p.records.list(SYSTEM_SUBJECT, 'group', { sort: 'name', order: 'asc', limit: 200 })).rows.map((g) => String(g.name));
  assert.deepEqual(sorted.filter((n) => /^x1 ?$/i.test(n)), ['X1', 'X1 ', 'x1'], 'byte order, as in JavaScript');
});

test('The connection string chooses the database', () => {
  assert.equal(dbKind(':memory:'), 'sqlite');
  assert.equal(dbKind('data/servry.db'), 'sqlite');
  assert.equal(dbKind('sqlite:data/servry.db'), 'sqlite');
  assert.equal(dbKind('postgres://servry@db/servry'), 'postgres');
  assert.equal(dbKind('postgresql://servry@db/servry'), 'postgres');
  assert.equal(dbKind('mysql://servry@db/servry'), 'mysql');
  assert.throws(() => dbKind('mongodb://db/servry'), /Unsupported database URL/);
});

test('Database settings come from the environment, with the password apart from the URL', async (t) => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'servry-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(dbConfigFromEnv({}, 'data/servry.db'), { db: 'data/servry.db', options: {} });
  assert.equal(dbConfigFromEnv({ SERVRY_DB: 'a.db' }, 'x').db, 'a.db');
  const url = 'postgres://servry@db/servry';
  assert.equal(dbConfigFromEnv({ SERVRY_DB: 'a.db', SERVRY_DB_URL: url }, 'x').db, url);
  assert.equal(dbConfigFromEnv({ SERVRY_DB_URL: url, SERVRY_DB_PASSWORD: 'secret' }, 'x').options.password, 'secret');
  writeFileSync(join(dir, 'pw'), 'from-file\n');
  assert.equal(dbConfigFromEnv({ SERVRY_DB_URL: url, SERVRY_DB_PASSWORD_FILE: join(dir, 'pw') }, 'x').options.password, 'from-file');
  assert.throws(() => dbConfigFromEnv({ SERVRY_DB_URL: url, SERVRY_DB_PASSWORD: 'a', SERVRY_DB_PASSWORD_FILE: join(dir, 'pw') }, 'x'), /not both/);
  // SQLite ignores password and CA settings, even broken ones inherited from the shell.
  assert.deepEqual(dbConfigFromEnv({ SERVRY_DB_URL: ':memory:', SERVRY_DB_PASSWORD_FILE: join(dir, 'missing') }, 'x'), { db: ':memory:', options: {} });
  assert.throws(
    () => dbConfigFromEnv({ SERVRY_DB_URL: url, SERVRY_DB_PASSWORD_FILE: join(dir, 'missing') }, 'x'),
    (e: Error) => e.message === 'SERVRY_DB_PASSWORD_FILE cannot be read',
  );
  // A password in the URL is refused by the drivers, so it cannot end up in logs or process listings.
  assert.throws(() => Store.open('postgres://servry:secret@db/servry'), /Ongeldige database-URL/);
  assert.throws(() => Store.open('mysql://servry:secret@db/servry'), /Ongeldige database-URL/);
});

test('PostgreSQL dialect numbers placeholders outside string literals', () => {
  assert.equal(postgresDialect.sql(`SELECT ? AS a, '?' AS "b", 'it''s ?' AS c WHERE x = ?`), `SELECT $1 AS a, '?' AS "b", 'it''s ?' AS c WHERE x = $2`);
  assert.equal(postgresDialect.orderBy('t0."x"', 'ASC'), 't0."x" ASC NULLS FIRST');
  assert.equal(postgresDialect.orderBy('t0."x"', 'DESC'), 't0."x" DESC NULLS LAST');
  assert.match(postgresDialect.fieldType({ name: 'title', type: 'string' } as any, false), /COLLATE "C"/);
});

test('MySQL dialect quotes identifiers with backticks and indexes long text by prefix', () => {
  assert.equal(mysqlDialect.sql(`SELECT "a"."id" FROM "user" a WHERE "kind" = '"x"'`), "SELECT `a`.`id` FROM `user` a WHERE `kind` = '\"x\"'");
  assert.equal(mysqlDialect.fieldType({ name: 'id', type: 'string' } as any, true), 'VARCHAR(191)');
  assert.equal(mysqlDialect.fieldType({ name: 'title', type: 'string' } as any, true), 'LONGTEXT');
  assert.equal(mysqlDialect.createIndex('ix', 't', ['a', 'b'], ['LONGTEXT', 'VARCHAR(191)']), 'CREATE INDEX `ix` ON `t` (`a`(191), `b`)');
  assert.match(mysqlDialect.createTable('t', ['`id` VARCHAR(191)']), /COLLATE=utf8mb4_0900_bin$/);
});

// Carried over from #23 (independent review of #21).
test('Parent queries wait for a child savepoint to finish rolling back', async (t) => {
  const s = await store(t);
  await s.transaction(async () => {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const child = s.transaction(async () => {
      await s.run(`INSERT INTO "item" VALUES (1, ?)`, ['child']);
      started.resolve();
      await finish.promise;
      throw new Error('cancel child');
    });
    await started.promise;
    const parentWrite = s.run(`INSERT INTO "item" VALUES (2, ?)`, ['parent']);
    finish.resolve();
    await assert.rejects(child, /cancel child/);
    await parentWrite;
  });
  assert.deepEqual(await names(s), ['parent']);
});

test('A failed scope settles its pending child before rolling back', async (t) => {
  const s = await store(t);
  for (const nested of [false, true]) {
    let child: Promise<unknown> | undefined;
    const fail = async () => {
      child = s.transaction(async () => {
        await sleep(5);
        await s.run(`INSERT INTO "item" VALUES (1, ?)`, ['pending child']);
      });
      child.catch(() => undefined);
      throw new Error('cancel scope');
    };
    if (nested) {
      await s.transaction(async () => {
        await assert.rejects(s.transaction(fail), /cancel scope/);
        await s.run(`INSERT INTO "item" VALUES (2, ?)`, ['surviving parent']);
      });
    } else {
      await assert.rejects(s.transaction(fail), /cancel scope/);
    }
    await child;
    assert.deepEqual(await names(s), nested ? ['surviving parent'] : []);
  }
});
