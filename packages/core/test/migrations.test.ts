// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests of the numbered migrations and the migration registry (T29): order, idempotence, refusal to start on a
// database that is newer than the code, and the version rules. Runs on the database that SERVRY_TEST_DB names.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import type { Migration, ServryModule } from '../src/index.ts';
import {
  MigrationError,
  Platform,
  SERVRY_VERSION,
  Store,
  checkMigrationList,
  compareVersions,
  coreModule,
  defineMigration,
  migrationChecksum,
  migrationStatus,
  parseVersion,
} from '../src/index.ts';
import { testDb, testDbKind } from './helpers/db.ts';

type T = { after: (fn: () => void | Promise<void>) => void };

/** A database that outlives one Platform, so that a second start sees what the first one left. */
async function persistentDb(t: T) {
  if (testDbKind() !== 'sqlite') return testDb();
  const dir = mkdtempSync(join(tmpdir(), 'servry-migrations-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { db: join(dir, 'servry.db'), dbOptions: {} };
}

/** Records which migrations ran, in the "widget" table that the declarative sync creates. */
const ran: string[] = [];

function migration(number: number, name: string, body = '', up?: (store: Store) => Promise<void>): Migration {
  return {
    number,
    name,
    checksum: migrationChecksum(`${number}:${name}:${body}`),
    up:
      up ??
      (async (store) => {
        ran.push(`${number}-${name}`);
        await store.run(`INSERT INTO "widget" ("id", "name") VALUES (?, ?)`, [`m${number}`, name]);
      }),
  };
}

const widgets = (migrations: Migration[]): ServryModule => ({
  name: 'widgets',
  label: 'Widgets',
  version: '0',
  dependsOn: ['core'],
  tables: [{ name: 'widget', label: 'Widgets', fields: [{ name: 'name', type: 'string' }] }],
  migrations,
});

async function start(t: T, target: { db: string; dbOptions: object }, migrations: Migration[], version = '1.2.3') {
  const p = await Platform.create({ ...target, modules: [coreModule, widgets(migrations)], version });
  t.after(() => p.close());
  return p;
}

async function refusal(target: { db: string; dbOptions: object }, migrations: Migration[], version = '1.2.3'): Promise<MigrationError> {
  try {
    const p = await Platform.create({ ...target, modules: [coreModule, widgets(migrations)], version });
    await p.close();
  } catch (err) {
    assert.ok(err instanceof MigrationError, `expected a MigrationError, got ${String(err)}`);
    return err;
  }
  assert.fail('Servry started on a database it should refuse');
}

test('Pending migrations run once, in order, and are recorded', async (t) => {
  ran.length = 0;
  const target = await persistentDb(t);
  const list = [migration(1, 'first'), migration(2, 'second')];
  const first = await start(t, target, list);
  assert.deepEqual(ran, ['1-first', '2-second']);
  const rows = await first.store.all(`SELECT "module", "number", "name", "checksum", "servry_version" FROM "_servry_migration" WHERE "module" <> 'core' ORDER BY "number"`);
  assert.deepEqual(
    rows.map((r) => [r.module, Number(r.number), r.name, r.checksum, r.servry_version]),
    [
      ['widgets', 1, 'first', list[0].checksum, '1.2.3'],
      ['widgets', 2, 'second', list[1].checksum, '1.2.3'],
    ],
  );
  assert.equal((await first.store.get(`SELECT "value" FROM "_servry_meta" WHERE "key" = 'schema_version'`))?.value, '1.2.3');
  await first.close();

  // A second start runs nothing; a third with a new migration runs only that one.
  await (await start(t, target, list)).close();
  assert.deepEqual(ran, ['1-first', '2-second']);
  const third = await start(t, target, [...list, migration(3, 'third')]);
  assert.deepEqual(ran, ['1-first', '2-second', '3-third']);
  assert.equal(Number((await third.store.get(`SELECT COUNT(*) AS n FROM "widget"`))?.n), 3);
});

test('Migrations run after the declarative sync and module by module in dependency order', async (t) => {
  const order: string[] = [];
  const target = await persistentDb(t);
  const later: ServryModule = {
    name: 'later',
    label: 'Later',
    version: '0',
    dependsOn: ['widgets'],
    extend: { widget: [{ name: 'colour', type: 'string' }] },
    migrations: [
      migration(1, 'paint', '', async (store) => {
        order.push('later 1');
        // The column comes from the declarative sync, which has already run.
        await store.run(`UPDATE "widget" SET "colour" = 'blue'`);
      }),
    ],
  };
  const w = widgets([migration(1, 'make', '', async (store) => {
    order.push('widgets 1');
    await store.run(`INSERT INTO "widget" ("id", "name") VALUES ('w1', 'one')`);
  })]);
  // Listed in the "wrong" order: the platform sorts modules by dependency.
  const p = await Platform.create({ ...target, modules: [later, w, coreModule], version: '1.0.0' });
  t.after(() => p.close());
  assert.deepEqual(order, ['widgets 1', 'later 1']);
  assert.equal((await p.store.get(`SELECT "colour" FROM "widget" WHERE "id" = 'w1'`))?.colour, 'blue');
});

test('A failing migration stops start-up and is not recorded', async (t) => {
  const target = await persistentDb(t);
  const failing = migration(1, 'broken', '', async (store) => {
    await store.run(`INSERT INTO "widget" ("id", "name") VALUES ('half', 'done')`);
    throw new Error('boom');
  });
  await assert.rejects(
    Platform.create({ ...target, modules: [coreModule, widgets([failing])], version: '1.0.0' }),
    /Migration widgets 0001 \(broken\) failed: boom/,
  );
  const p = await start(t, target, [], '1.0.0');
  assert.equal((await p.store.all(`SELECT * FROM "_servry_migration" WHERE "module" <> 'core'`)).length, 0);
  if (testDbKind() !== 'mysql') {
    // In a transaction, the partial work is rolled back with it. MySQL migrations must be safe to run again instead.
    assert.equal((await p.store.all(`SELECT * FROM "widget"`)).length, 0);
  }
});

test('A changed migration refuses to start and names the module, number and what to do', async (t) => {
  const target = await persistentDb(t);
  await (await start(t, target, [migration(1, 'first')], '1.0.0')).close();
  const err = await refusal(target, [migration(1, 'first', 'edited after release')], '1.0.0');
  assert.match(err.message, /widgets 0001 \(first\)/);
  assert.match(err.message, /checksum mismatch/);
  assert.match(err.message, /restore the backup/);
});

test('A migration that the code does not know refuses to start', async (t) => {
  const target = await persistentDb(t);
  await (await start(t, target, [migration(1, 'first'), migration(2, 'second')], '1.0.0')).close();
  const err = await refusal(target, [migration(1, 'first')], '1.0.0');
  assert.match(err.message, /widgets 0002 \(second\) was applied by Servry 1\.0\.0/);
  assert.match(err.message, /Start Servry 1\.0\.0 or later/);
});

test('Applied migrations of a module that is not loaded do not block start-up', async (t) => {
  const target = await persistentDb(t);
  await (await start(t, target, [migration(1, 'first')], '1.0.0')).close();
  const p = await Platform.create({ ...target, modules: [coreModule], version: '1.0.0' });
  t.after(() => p.close());
  const status = await migrationStatus(p.store, [{ name: 'core', migrations: coreModule.migrations ?? [] }], '1.0.0');
  assert.deepEqual(status.problems, []);
  assert.deepEqual(status.otherModules.map((m) => [m.module, m.number, m.state]), [['widgets', 1, 'module-not-loaded']]);
});

test('A refused start writes nothing to the database', async (t) => {
  const target = await persistentDb(t);
  const first = await start(t, target, [migration(1, 'first')], '1.0.0');
  // A registry that is only partly there: the refusal must not complete it.
  await first.store.exec(`DROP TABLE "_servry_migration"`);
  await first.store.run(`UPDATE "_servry_meta" SET "value" = '2.0.0' WHERE "key" = 'schema_version'`);
  await first.close();

  const gadgets: ServryModule = { name: 'gadgets', label: 'Gadgets', version: '0', dependsOn: ['core'], tables: [{ name: 'gadget', label: 'Gadgets', fields: [{ name: 'name', type: 'string' }] }] };
  await assert.rejects(Platform.create({ ...target, modules: [coreModule, widgets([]), gadgets], version: '1.0.0' }), MigrationError);

  // The check runs before the registry tables and the declarative sync, so neither the dropped registry table
  // nor the new module's table was created by the refused start.
  const s = Store.open(target.db, target.dbOptions);
  t.after(() => s.close());
  assert.equal((await s.dialect.columns(s, '_servry_migration')).size, 0, 'the registry table was not recreated');
  assert.equal((await s.dialect.columns(s, 'gadget')).size, 0, 'no table of the new module');
  assert.equal((await s.get(`SELECT "value" FROM "_servry_meta" WHERE "key" = 'schema_version'`))?.value, '2.0.0');
});

test('A higher schema_version refuses to start; a lower patch starts; schema_version never goes down', async (t) => {
  const target = await persistentDb(t);
  await (await start(t, target, [], '1.3.2')).close();

  for (const older of ['1.2.9', '0.9.0', '1.2.0-rc.1']) {
    const err = await refusal(target, [], older);
    assert.match(err.message, new RegExp(`migrated by Servry 1\\.3\\.2; this is Servry ${older.replace(/\./g, '\\.')}`));
    assert.match(err.message, /Start Servry 1\.3 or later/);
  }

  // Same minor, lower patch: allowed, and schema_version stays at the highest version.
  const lower = await start(t, target, [], '1.3.0');
  assert.equal((await lower.store.get(`SELECT "value" FROM "_servry_meta" WHERE "key" = 'schema_version'`))?.value, '1.3.2');
  await lower.close();

  const newer = await start(t, target, [], '1.4.0-alpha.1');
  assert.equal((await newer.store.get(`SELECT "value" FROM "_servry_meta" WHERE "key" = 'schema_version'`))?.value, '1.4.0-alpha.1');
});

test('A database migrated before the registry existed gets one, and the platform carries the product version', async (t) => {
  const target = await persistentDb(t);
  const p = await Platform.create({ ...target, modules: [coreModule] });
  t.after(() => p.close());
  assert.equal(p.version, SERVRY_VERSION);
  // Simulate a database from before T29: drop the registry and start again.
  await p.store.exec(`DROP TABLE "_servry_migration"`);
  await p.store.exec(`DROP TABLE "_servry_meta"`);
  await p.close();
  ran.length = 0;
  const again = await start(t, target, [migration(1, 'first')], SERVRY_VERSION);
  assert.deepEqual(ran, ['1-first']);
  assert.equal((await again.store.get(`SELECT "value" FROM "_servry_meta" WHERE "key" = 'schema_version'`))?.value, SERVRY_VERSION);
});

test('migrationStatus is read-only on a database without a registry', async (t) => {
  const target = await persistentDb(t);
  const p = await Platform.create({ ...target, modules: [coreModule] });
  t.after(() => p.close());
  await p.store.exec(`DROP TABLE "_servry_migration"`);
  await p.store.exec(`DROP TABLE "_servry_meta"`);
  const status = await migrationStatus(p.store, [{ name: 'widgets', migrations: [migration(1, 'first')] }], '1.0.0');
  assert.equal(status.schemaVersion, null);
  assert.deepEqual(status.modules, [{ name: 'widgets', applied: [], pending: [{ number: 1, name: 'first' }] }]);
  assert.equal((await p.store.dialect.columns(p.store, '_servry_migration')).size, 0, 'no table was created');
});

test('defineMigration takes the number from the file name and checksums the file', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-migration-file-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = `export const name = 'convert';\nexport async function up() {}\n`;
  writeFileSync(join(dir, '0007-convert.ts'), source);
  writeFileSync(join(dir, '0008-crlf.ts'), source.replace(/\n/g, '\r\n'));
  const up = async () => undefined;
  const m = defineMigration(pathToFileURL(join(dir, '0007-convert.ts')), { name: 'convert', up });
  assert.equal(m.number, 7);
  assert.equal(m.name, 'convert');
  assert.equal(m.checksum, migrationChecksum(source));
  assert.match(m.checksum, /^[0-9a-f]{64}$/);
  // A checkout with CRLF line endings gives the same checksum.
  assert.equal(defineMigration(pathToFileURL(join(dir, '0008-crlf.ts')), { name: 'crlf', up }).checksum, m.checksum);

  writeFileSync(join(dir, 'convert.ts'), source);
  assert.throws(() => defineMigration(pathToFileURL(join(dir, 'convert.ts')), { name: 'x', up }), /NNNN-short-name\.ts/);
  assert.throws(() => defineMigration(pathToFileURL(join(dir, '0007-convert.ts')), { name: '', up }), /must export a name/);
});

test('Migration lists must be numbered 1, 2, 3 ... in order', () => {
  checkMigrationList('m', [migration(1, 'a'), migration(2, 'b')]);
  assert.throws(() => checkMigrationList('m', [migration(1, 'a'), migration(3, 'c')]), /migration 0003 is in position 2/);
  assert.throws(() => checkMigrationList('m', [migration(2, 'b'), migration(1, 'a')]), /migration 0002 is in position 1/);
  assert.throws(
    () => new Platform({ modules: [coreModule, widgets([migration(1, 'a'), migration(1, 'again')])] }, undefined as never),
    /Module 'widgets': migration 0001 is in position 2/,
  );
});

test('Versions compare by SemVer 2.0 precedence', () => {
  const sorted = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.1.0', '2.0.0'];
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(compareVersions(parseVersion(sorted[i - 1])!, parseVersion(sorted[i])!) < 0, `${sorted[i - 1]} < ${sorted[i]}`);
    assert.ok(compareVersions(parseVersion(sorted[i])!, parseVersion(sorted[i - 1])!) > 0);
  }
  assert.equal(compareVersions(parseVersion('1.0.0+build.1')!, parseVersion('1.0.0')!), 0);
  for (const bad of ['1.0', 'v1.0.0', '01.0.0', '1.0.0-', '']) assert.equal(parseVersion(bad), null, bad);
  assert.throws(() => new Platform({ modules: [coreModule], version: 'latest' }, undefined as never), /not a SemVer version/);
});
