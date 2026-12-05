// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests van het rechtenmodel. De belangrijkste: het SQL-filter (lijsten) en de JS-controle (losse records)
// moeten voor willekeurige voorwaarden en willekeurige data precies hetzelfde antwoord geven.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ServryModule, Cond, Row, SqlValue, Subject } from '../src/index.ts';
import { Platform, SYSTEM_SUBJECT, coreModule, evaluate, parseCondition, toSql } from '../src/index.ts';
import { testDb, testDbKind } from './helpers/db.ts';

const testModule: ServryModule = {
  name: 'test',
  label: 'Test',
  version: '0.0.0',
  dependsOn: ['core'],
  tables: [
    {
      name: 'doc',
      label: 'Documenten',
      display: 'title',
      fields: [
        { name: 'title', type: 'string', required: true },
        { name: 'owner', type: 'reference', ref: 'user' },
        { name: 'team', type: 'string' },
        { name: 'level', type: 'integer' },
        { name: 'score', type: 'number' },
        { name: 'secret', type: 'boolean' },
        { name: 'state', type: 'choice', choices: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }] },
        { name: 'due', type: 'datetime' },
        { name: 'parent', type: 'reference', ref: 'doc' },
        { name: 'notes', type: 'text' },
      ],
    },
    {
      name: 'comment',
      label: 'Reacties',
      fields: [
        { name: 'doc', type: 'reference', ref: 'doc', required: true },
        { name: 'body', type: 'text' },
      ],
    },
  ],
  policies: [
    { id: 't.doc.team', table: 'doc', actions: ['read'], roles: ['r1'], when: { team: '$user.team' } },
    {
      id: 't.doc.level',
      table: 'doc',
      actions: ['read'],
      roles: ['r2'],
      when: { $or: [{ level: { $gte: 2 } }, { owner: '$user.id' }] },
      fields: { read: ['title', 'level', 'owner'] },
    },
    { id: 't.doc.boss', table: 'doc', actions: ['read', 'update', 'delete'], roles: ['boss'] },
    { id: 't.doc.secret', table: 'doc', actions: ['read'], effect: 'deny', exceptRoles: ['boss'], when: { secret: true } },
    { id: 't.doc.parent', table: 'doc', actions: ['read'], roles: ['r3'], when: { parent: { $can: 'read' } } },
    {
      id: 't.doc.create',
      table: 'doc',
      actions: ['create'],
      roles: ['r1'],
      when: { team: '$user.team' },
      fields: { write: ['title', 'team', 'level', 'notes'] },
    },
    {
      id: 't.doc.update-own',
      table: 'doc',
      actions: ['update'],
      roles: ['r1'],
      when: { team: '$user.team' },
      fields: { write: ['title', 'team', 'notes'] },
    },
    { id: 't.comment.read', table: 'comment', actions: ['read'], when: { doc: { $can: 'read' } } },
  ],
};

/** Deterministische random generator, zodat een mislukte test reproduceerbaar is. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DOMAIN: Record<string, unknown[]> = {
  team: ['red', 'blue', 'green', null, '1'],
  level: [0, 1, 2, 3, null],
  score: [0, 1.5, 2, -1, null],
  secret: [true, false, null],
  state: ['a', 'b', 'c', null],
  due: ['2026-01-01T10:00:00.000Z', '2026-06-01T10:00:00.000Z', '2027-01-01T00:00:00.000Z', null],
  owner: ['u1', 'u2', null],
  title: ['x', 'y', 'z'],
};
// 2.5, '1.5', -0.5 and 1e20 are fractional or out-of-range thresholds for the integer field 'level'.
const EXTRA_OPERANDS: unknown[] = ['1', 1, true, false, 'abc', 2.0, 2.5, '1.5', -0.5, 1e20, '2026-03-01', '$user.team', '$user.level', '$user.list', '$user.none', '$user.id', '$user.groups'];
const FIELDS = Object.keys(DOMAIN);
const OPS = ['$eq', '$ne', '$in', '$nin', '$gt', '$gte', '$lt', '$lte', '$null'];

async function setup() {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, testModule] });
  const r = p.records;
  await r.create(SYSTEM_SUBJECT, 'user', { id: 'u1', name: 'Een' });
  await r.create(SYSTEM_SUBJECT, 'user', { id: 'u2', name: 'Twee' });
  return p;
}

async function seedDocs(p: Platform, rand: () => number, n: number): Promise<string[]> {
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const data: Row = { id: `d${i}` };
    for (const f of FIELDS) data[f] = pick(DOMAIN[f]);
    data.parent = ids.length && rand() < 0.6 ? pick(ids) : null;
    await p.records.create(SYSTEM_SUBJECT, 'doc', data);
    ids.push(data.id);
  }
  return ids;
}

function randomCondition(rand: () => number, depth = 0): Record<string, unknown> {
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const x = rand();
  if (depth < 3 && x < 0.15) return { $and: [randomCondition(rand, depth + 1), randomCondition(rand, depth + 1)] };
  if (depth < 3 && x < 0.3) return { $or: [randomCondition(rand, depth + 1), randomCondition(rand, depth + 1)] };
  if (depth < 3 && x < 0.38) return { $not: randomCondition(rand, depth + 1) };
  if (depth < 3 && x < 0.43) return { parent: { $can: 'read' } };
  const field = pick(FIELDS);
  const op = pick(OPS);
  const scalar = () => (rand() < 0.7 ? pick(DOMAIN[field]) : pick(EXTRA_OPERANDS));
  let value: unknown;
  if (op === '$null') value = rand() < 0.5;
  else if (op === '$in' || op === '$nin') value = rand() < 0.25 ? pick(['$user.list', '$user.team', '$user.none']) : Array.from({ length: Math.floor(rand() * 4) }, scalar);
  else value = scalar();
  if (op === '$eq' && rand() < 0.3) return { [field]: value };
  return { [field]: { [op]: value } };
}

const subjects: Subject[] = [
  { id: 'u1', roles: ['r1'], groups: [], attrs: { team: 'red', level: 2, list: ['blue', null, 2] } },
  { id: 'u2', roles: ['r2'], groups: ['g1'], attrs: { team: ['red', 'blue'], level: '1', list: [] } },
  { id: 'u1', roles: ['r1', 'r2'], groups: [], attrs: { team: null, level: null, list: [1, 3] } },
  { id: 'u2', roles: ['r3'], groups: [], attrs: { team: 'green' } },
  { id: 'u1', roles: ['r3', 'r1'], groups: [], attrs: { team: 'blue', list: ['a', 'b'] } },
  { id: 'u2', roles: ['boss'], groups: [], attrs: {} },
  { id: 'u9', roles: [], groups: [], attrs: {} },
];

test('SQL-filter en JS-evaluatie geven voor willekeurige voorwaarden hetzelfde resultaat', async () => {
  const p = await setup();
  const rand = rng(42);
  await seedDocs(p, rand, 80);
  const loaded: Row[] = [];
  for (const r of await p.store.all(`SELECT "id" FROM "doc"`)) loaded.push((await p.records.load('doc', String(r.id)))!);
  let checked = 0;
  for (let i = 0; i < 1500; i++) {
    const input = randomCondition(rand);
    const cond: Cond = parseCondition(input, 'doc', p.schema);
    for (const s of subjects) {
      const params: SqlValue[] = [];
      const aliases = { n: 0 };
      const sql = toSql(cond, 'doc', 't0', p.access.compileEnv(s, 0, aliases), params);
      const viaSql = new Set((await p.store.all(`SELECT t0."id" FROM "doc" t0 WHERE ${sql}`, params)).map((r) => String(r.id)));
      const viaJs = new Set<string>();
      for (const row of loaded) if (await evaluate(cond, row, 'doc', p.access.compileEnv(s))) viaJs.add(String(row.id));
      assert.deepEqual(
        [...viaSql].sort(),
        [...viaJs].sort(),
        `Verschil voor ${JSON.stringify(input)} en subject ${JSON.stringify(s)}\nSQL: ${sql}\nparams: ${JSON.stringify(params)}`,
      );
      checked++;
    }
  }
  assert.ok(checked > 10000);
});

test('Lijsten bevatten precies de records die per stuk leesbaar zijn (inclusief deny en $can)', async () => {
  const p = await setup();
  await seedDocs(p, rng(7), 60);
  for (let i = 0; i < 40; i++) await p.records.create(SYSTEM_SUBJECT, 'comment', { doc: `d${i}`, body: `reactie ${i}` });
  for (const s of subjects) {
    for (const table of ['doc', 'comment']) {
      const listed = (await p.records.list(s, table, { limit: 200 })).rows.map((r) => String(r.id)).sort();
      const all = (await p.store.all(`SELECT "id" FROM "${table}"`)).map((r) => String(r.id));
      const readable: string[] = [];
      for (const id of all) if (await p.access.canId(s, table, 'read', id)) readable.push(id);
      readable.sort();
      assert.deepEqual(listed, readable, `tabel ${table}, subject ${JSON.stringify(s.roles)}`);
    }
  }
});

test('Een deny-regel wint van allow, behalve voor uitgezonderde rollen', async () => {
  const p = await setup();
  await p.records.create(SYSTEM_SUBJECT, 'doc', { id: 's1', title: 'geheim', team: 'red', secret: true });
  const r1: Subject = { id: 'u1', roles: ['r1'], groups: [], attrs: { team: 'red' } };
  const boss: Subject = { id: 'u2', roles: ['boss'], groups: [], attrs: {} };
  assert.equal(await p.access.canId(r1, 'doc', 'read', 's1'), false);
  assert.equal(await p.access.canId(boss, 'doc', 'read', 's1'), true);
  const e = await p.access.explain(r1, 'doc', 'read', (await p.records.load('doc', 's1'))!);
  assert.equal(e.allowed, false);
  assert.match(e.reason, /t\.doc\.secret/);
});

test('Veldrechten: vereniging per record, filteren alleen op velden die overal zichtbaar zijn', async () => {
  const p = await setup();
  await p.records.create(SYSTEM_SUBJECT, 'doc', { id: 'a', title: 'A', team: 'red', level: 0, notes: 'interne notitie' });
  await p.records.create(SYSTEM_SUBJECT, 'doc', { id: 'b', title: 'B', team: 'blue', level: 3, notes: 'andere notitie' });
  const both: Subject = { id: 'u1', roles: ['r1', 'r2'], groups: [], attrs: { team: 'red' } };
  const a = await p.records.get(both, 'doc', 'a');
  const b = await p.records.get(both, 'doc', 'b');
  assert.equal(a.notes, 'interne notitie', 'via t.doc.team alle velden');
  assert.equal(b.notes, undefined, 'alleen via t.doc.level: beperkte velden');
  assert.deepEqual(Object.keys(b).filter((k) => !k.startsWith('_')).sort(), ['id', 'level', 'owner', 'title']);
  await assert.rejects(async () => await p.records.list(both, 'doc', { filter: { team: 'blue' } }), /cannot filter on 'team'/);
  assert.equal((await p.records.list(both, 'doc', { filter: { level: { $gte: 3 } } })).total, 1);
});

test('Aanmaken en wijzigen: create-regel, schrijfbare velden en check na wijziging', async () => {
  const p = await setup();
  const r1: Subject = { id: 'u1', roles: ['r1'], groups: [], attrs: { team: 'red' } };
  const doc = await p.records.create(r1, 'doc', { title: 'Nieuw', team: 'red', level: 1 });
  assert.equal(doc.title, 'Nieuw');
  await assert.rejects(async () => await p.records.create(r1, 'doc', { title: 'X', team: 'blue' }), /not allowed to create this record/);
  await assert.rejects(async () => await p.records.create(r1, 'doc', { title: 'X', team: 'red', score: 3 }), /may not fill in these fields: score/);
  await assert.rejects(async () => await p.records.create(r1, 'doc', { title: 'X', team: 'red', created_by: 'u2' }), /managed by the system/);
  await assert.rejects(async () => await p.records.update(r1, 'doc', doc.id, { level: 5 }), /may not change these fields: level/);
  await assert.rejects(async () => await p.records.update(r1, 'doc', doc.id, { team: 'blue' }), /outside your permissions/);
  const updated = await p.records.update(r1, 'doc', doc.id, { title: 'Aangepast', level: 1 });
  assert.equal(updated.title, 'Aangepast');
  const tl = await p.records.timeline(r1, 'doc', doc.id);
  assert.deepEqual(tl.map((e) => e.kind), ['created', 'updated']);
  assert.deepEqual(Object.keys(tl[1].data.changes as object), ['title']);
});

test('Niet-leesbare records bestaan niet voor de gebruiker (404), ook niet via verwijzingen', async () => {
  const p = await setup();
  await p.records.create(SYSTEM_SUBJECT, 'doc', { id: 'blue1', title: 'Blauw', team: 'blue' });
  const r1: Subject = { id: 'u1', roles: ['r1'], groups: [], attrs: { team: 'red' } };
  await assert.rejects(async () => await p.records.get(r1, 'doc', 'blue1'), (e: any) => e.status === 404);
  await assert.rejects(async () => await p.records.update(r1, 'doc', 'blue1', { title: 'x' }), (e: any) => e.status === 404);
  await assert.rejects(async () => await p.records.timeline(r1, 'doc', 'blue1'), (e: any) => e.status === 404);
  await assert.rejects(async () => await p.records.get(r1, 'doc', 'bestaat-niet'), (e: any) => e.status === 404);
});

test('Uitleg schermt waarden af van velden die de vrager niet mag zien', async () => {
  const p = await setup();
  await p.records.create(SYSTEM_SUBJECT, 'doc', { id: 'c', title: 'C', team: 'blue', level: 3 });
  const r2: Subject = { id: 'u2', roles: ['r2'], groups: [], attrs: {} };
  const row = (await p.records.load('doc', 'c'))!;
  const e = await p.access.explain(r2, 'doc', 'read', row, { hidden: new Set(['team', 'secret']), onlyOwn: true });
  assert.equal(e.allowed, true);
  assert.ok(e.policies.every((x) => x.roleMatch || x.roles.length === 0));
  const text = JSON.stringify(e.policies.flatMap((x) => x.trace));
  assert.ok(!text.includes('"blue"'), 'waarde van team mag niet in de uitleg staan');
  assert.ok(text.includes('level (3)'));
});

test('Integer fields: one range for writes and comparisons, the same answer in SQL and JavaScript at its edges', async (t) => {
  const p = await setup();
  t.after(() => p.close());
  const MAX = Number.MAX_SAFE_INTEGER;
  for (const [id, level] of [['max', MAX], ['min', -MAX], ['near', MAX - 1], ['zero', 0]] as const) {
    await p.records.create(SYSTEM_SUBJECT, 'doc', { id, title: id, level });
  }
  // Writes outside ±(2^53 - 1) are refused: JavaScript could not tell those values apart.
  for (const level of [MAX + 1, -(MAX + 1), 1e20, '9007199254740993']) {
    await assert.rejects(p.records.create(SYSTEM_SUBJECT, 'doc', { title: 'too big', level }), /must be a whole number between/);
  }
  await assert.rejects(p.records.update(SYSTEM_SUBJECT, 'doc', 'zero', { level: MAX + 2 }), /must be a whole number between/);

  const loaded: Row[] = [];
  for (const id of ['max', 'min', 'near', 'zero']) loaded.push((await p.records.load('doc', id))!);
  const thresholds = [MAX, MAX - 1, MAX + 1, MAX + 2, -MAX, -(MAX + 1), 2 ** 63, 1e20, -1e20, 0.5, Infinity, -Infinity, '9007199254740991', '9007199254740992'];
  for (const op of ['$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin']) {
    for (const v of thresholds) {
      const input = { level: { [op]: op === '$in' || op === '$nin' ? [v, 0] : v } };
      const cond = parseCondition(input, 'doc', p.schema);
      const params: SqlValue[] = [];
      const sql = toSql(cond, 'doc', 't0', p.access.compileEnv(SYSTEM_SUBJECT, 0, { n: 0 }), params);
      const viaSql = (await p.store.all(`SELECT t0."id" FROM "doc" t0 WHERE ${sql}`, params)).map((r) => String(r.id)).sort();
      const viaJs: string[] = [];
      for (const row of loaded) if (await evaluate(cond, row, 'doc', p.access.compileEnv(SYSTEM_SUBJECT))) viaJs.push(String(row.id));
      assert.deepEqual(viaSql, viaJs.sort(), `${JSON.stringify(input)} (${String(v)})\nSQL: ${sql}`);
    }
  }
});

test('An integer stored earlier outside the range stays as it is when other fields change', async (t) => {
  const p = await setup();
  t.after(() => p.close());
  await p.records.create(SYSTEM_SUBJECT, 'doc', { id: 'old', title: 'old' });
  // SQLite keeps 1e20 as REAL (node:sqlite cannot return integers beyond 2^53 at all); PostgreSQL and MySQL keep
  // 2^53 + 1 in their BIGINT column and return it as text.
  const big = testDbKind() === 'sqlite' ? 1e20 : 2n ** 53n + 1n;
  await p.store.run(`UPDATE "doc" SET "level" = ? WHERE "id" = 'old'`, [big]);
  await p.records.update(SYSTEM_SUBJECT, 'doc', 'old', { title: 'renamed' });
  assert.equal((await p.records.load('doc', 'old'))!.title, 'renamed');
  assert.ok(await p.store.get(`SELECT 1 AS x FROM "doc" WHERE "id" = 'old' AND "level" = ?`, [big]), 'the stored value is unchanged');
});

test('Beleid wordt bij het laden gevalideerd', async () => {
  const bad = (policy: object) => async () =>
    Platform.create({ ...(await testDb()), modules: [coreModule, { ...testModule, name: 'bad', tables: [], policies: [policy as any] }, { ...testModule, policies: [] }] });
  await assert.rejects(bad({ id: 'x', table: 'doc', actions: ['read'], when: { nope: 1 } }), /Unknown field 'nope'/);
  await assert.rejects(bad({ id: 'x', table: 'doc', actions: ['read'], when: { level: { $regex: 'a' } } }), /Unknown operator/);
  await assert.rejects(bad({ id: 'x', table: 'doc', actions: ['read'], when: { title: { $can: 'read' } } }), /only works on reference fields/);
  await assert.rejects(bad({ id: 'x', table: 'doc', actions: ['fly'] }), /actions/);
  await assert.rejects(bad({ id: 'x', table: 'nope', actions: ['read'] }), /unknown table/);
  await assert.rejects(bad({ id: 'x', table: 'doc', actions: ['read'], effect: 'deny', fields: { read: ['title'] } }), /field rules/);
  await assert.rejects(bad({ id: 'x', table: 'doc', actions: ['read'], fields: { read: ['bestaat_niet'] } }), /unknown field/);
});

test('Systeemvelden en geheime velden zijn nooit via de API te lezen of te schrijven', async () => {
  const p = await setup();
  const anne = { id: 'admin', roles: ['admin'], groups: [], attrs: {} } as Subject;
  await p.issueToken('u1');
  const u = await p.records.get(anne, 'user', 'u1');
  assert.equal(u.api_token_hash, undefined);
  await assert.rejects(async () => await p.records.update(anne, 'user', 'u1', { api_token_hash: 'x' }), /managed by the system/);
  await assert.rejects(async () => await p.records.list(anne, 'user', { filter: { api_token_hash: 'x' } }), /cannot be filtered on/);
});
