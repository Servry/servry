// SPDX-License-Identifier: AGPL-3.0-or-later
// Configuration as code (T15): export the configuration tables, import them with a preview, and never export
// secrets.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, SYSTEM_SUBJECT, applyImport, exportConfig, planImport, type Platform } from '@servry/core';
import { createPlatform } from '../src/app.ts';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const SECRET_HASH = 'fictional-secret-hash-3f9a';

async function platform(t: { after: (fn: () => void) => void }): Promise<Platform> {
  const p = await createPlatform(await testDb());
  t.after(() => p.close());
  return p;
}

function folder(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'servry-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function configure(p: Platform) {
  await p.records.create(SYSTEM_SUBJECT, 'sla_policy', { id: 'sla-standard', name: 'Standard', targets: { '1': { response: 60 } }, holidays: ['2026-12-25'] });
  await p.records.create(SYSTEM_SUBJECT, 'sla_policy', { id: 'sla-24x7', name: 'Around the clock', schedule: '24x7', is_default: false });
  await p.records.create(SYSTEM_SUBJECT, 'group', { id: 'g-support', name: 'Support', email: 'support@example.org' });
  await p.records.create(SYSTEM_SUBJECT, 'crm_connector', {
    id: 'crm-test',
    name: 'Fictional CRM',
    kind: 'json_rest',
    source: 'fictional',
    base_url: 'https://crm.example.org/api',
    secret_env: 'SERVRY_CRM_FICTIONAL',
    tier_map: { gold: 'sla-24x7' },
    push_token_hash: SECRET_HASH,
  });
  await p.records.update(SYSTEM_SUBJECT, 'crm_connector', 'crm-test', { last_sync_at: '2026-12-06T10:00:00.000Z', last_result: { ok: true } });
}

const files = (dir: string) => Object.fromEntries(readdirSync(dir).sort().map((n) => [n, readFileSync(join(dir, n), 'utf8')]));

test('export, then import on an empty database, gives the same configuration; secrets and system fields stay out', async (t) => {
  const source = await platform(t);
  await configure(source);
  const out = folder(t);
  const written = await exportConfig(source, out);
  assert.deepEqual(written.map((w) => w.table).sort(), ['alert_source', 'crm_connector', 'group', 'mail_inbox', 'mail_template', 'sla_policy']);
  const exported = files(out);
  for (const text of Object.values(exported)) {
    assert.ok(!text.includes(SECRET_HASH), 'no secret field values');
    assert.ok(!/"(push_token_hash|api_token_hash|created_at|updated_at|created_by|updated_by|last_sync_at|last_result)"/.test(text), 'no secret or system fields');
  }
  assert.ok(!('user.json' in exported) && !('case.json' in exported), 'only configuration tables');
  const sla = JSON.parse(exported['sla_policy.json']);
  assert.deepEqual(sla.records.map((r: { id: string }) => r.id), ['sla-24x7', 'sla-standard'], 'sorted by id');

  const target = await platform(t);
  const plan = await planImport(target, out);
  assert.equal(plan.changes.filter((c) => c.action === 'add').length, 4);
  await applyImport(target, plan);
  const again = folder(t);
  await exportConfig(target, again);
  assert.deepEqual(files(again), exported);
  // Through RecordService: the timeline records the import.
  const timeline = await target.store.all(`SELECT "kind" FROM "_timeline" WHERE "table_name" = 'sla_policy' AND "record_id" = 'sla-standard'`);
  assert.deepEqual(timeline.map((r) => r.kind), ['created']);
  // A second import changes nothing.
  const second = await planImport(target, out);
  assert.equal(second.changes.length, 0);
  assert.equal(second.unchanged, 4);
});

test('a dry run changes nothing; an import changes and, with prune, removes', async (t) => {
  const p = await platform(t);
  await configure(p);
  const out = folder(t);
  await exportConfig(p, out);
  const sla = JSON.parse(readFileSync(join(out, 'sla_policy.json'), 'utf8'));
  sla.records = sla.records.filter((r: { id: string }) => r.id !== 'sla-24x7');
  sla.records[0].name = 'Standard (renamed)';
  writeFileSync(join(out, 'sla_policy.json'), JSON.stringify(sla));
  const before = await p.store.all(`SELECT "kind" FROM "_timeline"`);

  const dry = await planImport(p, out);
  assert.deepEqual(dry.changes.map((c) => `${c.action} ${c.id} ${(c.fields ?? []).join(',')}`), ['change sla-standard name']);
  assert.deepEqual(dry.kept, [{ table: 'sla_policy', id: 'sla-24x7' }]);
  assert.equal((await p.records.load('sla_policy', 'sla-standard'))?.name, 'Standard', 'planning changes nothing');
  assert.equal((await p.store.all(`SELECT "kind" FROM "_timeline"`)).length, before.length);

  await applyImport(p, dry);
  assert.equal((await p.records.load('sla_policy', 'sla-standard'))?.name, 'Standard (renamed)');
  assert.ok(await p.records.load('sla_policy', 'sla-24x7'), 'kept without prune');

  const pruned = await planImport(p, out, { prune: true });
  assert.deepEqual(pruned.changes.map((c) => `${c.action} ${c.id}`), ['remove sla-24x7']);
  await applyImport(p, pruned);
  assert.equal(await p.records.load('sla_policy', 'sla-24x7'), undefined);
  assert.ok(await p.records.load('group', 'g-support'), 'other tables are untouched');
});

test('missing references are left empty with a warning; bad files are refused', async (t) => {
  const p = await platform(t);
  const out = folder(t);
  const file = (table: string, records: unknown[]) => writeFileSync(join(out, `${table}.json`), JSON.stringify({ format: 'servry.config/v1', table, module: 'core', records }));

  file('group', [{ id: 'g-ops', name: 'Operations', manager: 'u-nobody' }]);
  const plan = await planImport(p, out);
  assert.match(plan.warnings[0], /manager refers to user 'u-nobody', which does not exist here/);
  await applyImport(p, plan);
  assert.equal((await p.records.load('group', 'g-ops'))?.manager, null);

  const refused = async (records: unknown[], table = 'group') => {
    rmSync(join(out, 'group.json'), { force: true });
    file(table, records);
    await assert.rejects(planImport(p, out), ConfigError);
    rmSync(join(out, `${table}.json`), { force: true });
  };
  await refused([{ id: 'g-x', name: 'X', created_at: '2026-01-01T00:00:00.000Z' }]);
  await refused([{ id: 'u-x', name: 'X', api_token_hash: 'x' }], 'user');
  await refused([{ name: 'No id' }]);
  await refused([{ id: 'g-x', name: 'A' }, { id: 'g-x', name: 'B' }]);
  writeFileSync(join(out, 'sla_policy.json'), '{ not json');
  await assert.rejects(planImport(p, out), /not valid JSON/);
});
