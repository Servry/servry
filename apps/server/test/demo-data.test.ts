// SPDX-License-Identifier: AGPL-3.0-or-later
// Demo scenarios (T37): loading into an installation that is in use, idempotence, entitlement through the normal
// hooks, consumers without an account, and access for demo customers through the policy engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Platform, SYSTEM_SUBJECT, coreModule } from '@servry/core';
import { caseManagementModule, loadScenario, scenarios, ScenarioError } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { knowledgeModule } from '@servry/knowledge';
import { testDb, testDbEnv } from '../../../packages/core/test/helpers/db.ts';
import { createPlatform } from '../src/app.ts';

async function setup(t: { after: (fn: () => void) => void }, withKnowledge = true) {
  const modules = withKnowledge ? [coreModule, customerDataModule, caseManagementModule, knowledgeModule] : [coreModule, customerDataModule, caseManagementModule];
  const p = await Platform.create({ ...(await testDb()), modules, events: { enabled: true } });
  t.after(() => p.close());
  // An installation in use: an administrator and a case of its own, no sample data.
  await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-admin', name: 'Admin', email: 'admin@example.org', kind: 'staff', roles: ['admin'] });
  await p.records.create(SYSTEM_SUBJECT, 'account', { id: 'a-own', name: 'Own account' });
  await p.records.create(SYSTEM_SUBJECT, 'case', { id: 'own-case', subject: 'A real case', account: 'a-own' });
  return p;
}

const count = async (p: Platform, table: string) => Number((await p.store.get(`SELECT COUNT(*) AS n FROM "${table}"`))!.n);

test('every scenario loads into an installation in use, and loading it again creates nothing', async (t) => {
  const p = await setup(t);
  const events = await count(p, '_outbox');
  assert.ok(events > 0, 'the installation records events');
  for (const s of scenarios) {
    const first = await loadScenario(p, s.name);
    assert.ok(first.created > 20, `${s.name}: ${JSON.stringify(first)}`);
    assert.equal(first.skipped, 0);
  }
  const cases = await count(p, 'case');
  for (const s of scenarios) {
    const again = await loadScenario(p, s.name);
    assert.equal(again.created, 0, s.name);
  }
  assert.equal(await count(p, 'case'), cases);
  // Nothing of the installation itself changed, and the scenarios never set a default SLA policy.
  assert.equal((await p.records.load('case', 'own-case'))!.subject, 'A real case');
  assert.equal((await p.records.find('sla_policy', { is_default: true })).length, 0);
  // Sample data does not reach event receivers.
  assert.equal(await count(p, '_outbox'), events);
});

test('loading again keeps changes made to the demo data', async (t) => {
  const p = await setup(t);
  await loadScenario(p, 'telecom-b2c');
  await p.records.update(SYSTEM_SUBJECT, 'case', 'b2c-case-3', { subject: 'Changed by an agent' });
  await p.records.delete(SYSTEM_SUBJECT, 'case_note', 'b2c-note-6');
  const again = await loadScenario(p, 'telecom-b2c');
  assert.equal(again.created, 1); // only the deleted note comes back
  assert.equal((await p.records.load('case', 'b2c-case-3'))!.subject, 'Changed by an agent');
});

test('telecom-b2c: consumers without an account, with personal contracts that give the SLA', async (t) => {
  const p = await setup(t);
  await loadScenario(p, 'telecom-b2c');
  const c = (await p.records.load('case', 'b2c-case-1'))!;
  assert.equal(c.account, null);
  assert.equal(c.contract, 'b2c-k-noor');
  assert.equal(c.sla_policy, 'tel-sla-consumer-plus');
  assert.ok(c.resolution_due);
  assert.match(String(c.number), /^CS\d+$/);
  for (const contact of await p.records.find('contact', {})) {
    if (String(contact.id).startsWith('b2c-')) assert.equal(contact.account, null, String(contact.id));
  }
  // A prepaid consumer has no contract; without a default SLA policy the case has no deadlines.
  assert.equal((await p.records.load('case', 'b2c-case-12'))!.contract, null);
});

test('a demo consumer sees only their own cases; a business administrator sees their whole organisation', async (t) => {
  const p = await setup(t);
  await loadScenario(p, 'telecom-b2c');
  await loadScenario(p, 'telecom-b2b');
  const noor = (await p.subjectFor('b2c-u-noor'))!;
  const own = await p.records.list(noor, 'case', { limit: 100 });
  assert.deepEqual(own.rows.map((r) => r.id).sort(), ['b2c-case-1', 'b2c-case-11']);

  const erik = (await p.subjectFor('b2b-u-erik'))!;
  const havenstad = (await p.records.list(erik, 'case', { limit: 100 })).rows.map((r) => String(r.id));
  assert.ok(havenstad.includes('b2b-case-1'), 'a case of a child site');
  assert.ok(!havenstad.some((id) => id.startsWith('b2c-') || id === 'b2b-case-2'));

  // The site contact of Rotterdam sees the Rotterdam case, not the confidential fraud case of the parent account.
  const monique = (await p.subjectFor('b2b-u-monique'))!;
  const rdam = (await p.records.list(monique, 'case', { limit: 100 })).rows.map((r) => String(r.id));
  assert.ok(rdam.includes('b2b-case-1'));
  assert.ok(!rdam.includes('b2b-case-12'));
});

test('telecom-b2b: a site case gets the parent contract that covers child accounts', async (t) => {
  const p = await setup(t);
  await loadScenario(p, 'telecom-b2b');
  const c = (await p.records.load('case', 'b2b-case-1'))!;
  assert.equal(c.contract, 'b2b-k-havenstad');
  assert.equal(c.sla_policy, 'tel-sla-business-critical');
  // Both telecom scenarios share the operator: loading b2c afterwards finds its staff already there.
  const b2c = await loadScenario(p, 'telecom-b2c');
  assert.ok(b2c.existing >= 20, JSON.stringify(b2c));
});

test('without the knowledge module, articles are skipped and the rest loads', async (t) => {
  const p = await setup(t, false);
  const r = await loadScenario(p, 'managed-it');
  assert.equal(r.skipped, 2);
  assert.ok(await p.records.load('case', 'msp-case-1'));
});

test('an unknown scenario is refused with the list of scenarios', async (t) => {
  const p = await setup(t);
  await assert.rejects(loadScenario(p, 'nope'), (err: Error) => err instanceof ScenarioError && /telecom-b2c/.test(err.message));
});

const cli = resolve(dirname(fileURLToPath(import.meta.url)), '../src/cli.ts');

function run(args: string[], env: Record<string, string>) {
  const r = spawnSync(process.execPath, [cli, ...args], {
    env: { ...process.env, SERVRY_MODULES: '', ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('cli seed: lists the scenarios, loads them, is safe to repeat and refuses unknown names', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-seed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = await testDbEnv(dir);
  await (await createPlatform({ db: target.db, dbOptions: target.dbOptions })).close();

  const list = run(['seed', '--list'], target.env);
  assert.equal(list.code, 0, list.out);
  for (const s of scenarios) assert.match(list.out, new RegExp(`^${s.name} `, 'm'));

  const first = run(['seed', 'telecom-b2c', 'telecom-b2b'], target.env);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /^telecom-b2c: \d+ record\(s\) created, 0 already there\.$/m);
  assert.match(first.out, /^telecom-b2b: \d+ record\(s\) created, \d+ already there\.$/m);
  const again = run(['seed', 'telecom-b2c'], target.env);
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /^telecom-b2c: 0 record\(s\) created, \d+ already there\.$/m);

  const unknown = run(['seed', 'telecom-b2c', 'nope'], target.env);
  assert.equal(unknown.code, 2);
  assert.match(unknown.out, /Unknown scenario 'nope'/);
  assert.equal(run(['seed'], target.env).code, 2);

  const without = run(['seed', 'managed-it'], { ...target.env, SERVRY_MODULES: 'core' });
  assert.equal(without.code, 1, without.out);
  assert.match(without.out, /needs the case-management module/);
});
