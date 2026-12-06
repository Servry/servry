// SPDX-License-Identifier: AGPL-3.0-or-later
// Choosing modules (SERVRY_MODULES), background services in the module contract and the `modules` help command.
// See docs/10-modules-and-packaging.md.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import type { ModuleService, ServryModule } from '@servry/core';
import { AVAILABLE_MODULES, ModuleSelectionError, createPlatform, describeModules, formatModules, loadModules, parseSelection } from '../src/app.ts';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const main = resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.ts');

test('without a selection every module of the distribution loads', async () => {
  const all = AVAILABLE_MODULES.map((m) => m.name);
  assert.deepEqual(parseSelection(undefined), all);
  assert.deepEqual(parseSelection('  '), all);
  assert.deepEqual((await loadModules()).map((m) => m.name), all);
});

test('a selection always includes core, keeps the catalogue order and accepts commas and spaces', () => {
  assert.deepEqual(parseSelection('core'), ['core']);
  assert.deepEqual(parseSelection('case-management'), ['core', 'case-management']);
  assert.deepEqual(parseSelection('tmf-api, case-management'), ['core', 'case-management', 'tmf-api']);
  assert.deepEqual(parseSelection('crm-connectors case-management'), ['core', 'case-management', 'crm-connectors']);
});

test('an unknown module stops with the list of available modules', () => {
  assert.throws(() => parseSelection('case-management,itsm'), (err: unknown) => {
    assert.ok(err instanceof ModuleSelectionError);
    assert.match(err.message, /Unknown module "itsm"/);
    assert.match(err.message, /Available: core, case-management, crm-connectors, tmf-api/);
    return true;
  });
});

test('a missing dependency stops with what to add, instead of adding it silently', async () => {
  await assert.rejects(loadModules('tmf-api'), (err: unknown) => {
    assert.ok(err instanceof ModuleSelectionError);
    assert.match(err.message, /tmf-api needs case-management: add the missing modules to SERVRY_MODULES/);
    return true;
  });
});

test('only the engine: no case tables, no TM Forum routes, no background services', async (t) => {
  const p = await createPlatform({ ...(await testDb()), modules: await loadModules('core') });
  t.after(() => p.close());
  assert.deepEqual(p.modules.map((m) => m.name), ['core']);
  assert.equal(p.schema.has('case'), false);
  assert.equal(p.schema.has('tmf_hub'), false);
  assert.deepEqual(await p.startServices(), []);

  const admin = await p.records.create(SYSTEM_SUBJECT, 'user', { name: 'Ada Admin', email: 'ada@example.org', kind: 'staff', roles: ['admin'], active: true });
  const token = await p.issueToken(String(admin.id));
  const server = createServer(p, { dev: false });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auth = { authorization: `Bearer ${token}` };

  const meta = (await (await fetch(`${base}/api/meta`, { headers: auth })).json()) as {
    modules: { name: string; summary: string; docs: string | null; dependsOn: string[] }[];
    tables: Record<string, unknown>;
  };
  assert.deepEqual(meta.modules.map((m) => m.name), ['core']);
  assert.match(meta.modules[0]!.summary, /engine/);
  assert.equal(meta.modules[0]!.docs, 'packages/core/README.md');
  assert.ok(meta.tables.user);
  assert.equal(meta.tables.case, undefined);
  assert.equal((await fetch(`${base}/tmf-api/troubleTicket/v5/troubleTicket`, { headers: auth })).status, 404);
});

test('Case Management without the TM Forum module runs without the /hub dispatcher', async (t) => {
  const p = await createPlatform({ ...(await testDb()), modules: await loadModules('case-management') });
  t.after(() => p.close());
  assert.ok(p.schema.has('case'));
  assert.deepEqual(await p.startServices(), []);
});

test('the TM Forum module brings its /hub dispatcher as a background service', async (t) => {
  const p = await createPlatform(await testDb());
  t.after(() => p.close());
  assert.deepEqual(await p.startServices(), ['tmf-hub']);
  assert.deepEqual(await p.startServices(), ['tmf-hub'], 'starting twice does not start a second dispatcher');
  await p.stopServices();
});

test('services start in module order and stop in reverse order, also when one fails to stop', async (t) => {
  const order: string[] = [];
  const service = (name: string, failOnStop = false): ModuleService => ({
    name,
    start: () => void order.push(`start ${name}`),
    stop: async () => {
      order.push(`stop ${name}`);
      if (failOnStop) throw new Error('boom');
    },
  });
  const first: ServryModule = { name: 'first', label: 'First', version: '0.0.1', dependsOn: ['core'], services: () => [service('a', true)] };
  const second: ServryModule = { name: 'second', label: 'Second', version: '0.0.1', dependsOn: ['first'], services: () => [service('b')] };
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, second, first] });
  t.after(() => p.close());
  assert.deepEqual(await p.startServices(), ['a', 'b']);
  await p.stopServices();
  assert.deepEqual(order, ['start a', 'start b', 'stop b', 'stop a']);
});

test('the help overview says what each module solves, what it needs and whether it is on', async () => {
  const all = await describeModules(undefined);
  assert.equal(all.error, null);
  assert.ok(all.modules.every((m) => m.enabled && m.summary && m.docs));
  assert.deepEqual(all.modules.find((m) => m.name === 'tmf-api')?.needs, ['case-management']);

  const some = await describeModules('case-management');
  assert.deepEqual(some.modules.filter((m) => m.enabled).map((m) => m.name), ['core', 'case-management']);
  const text = formatModules(some);
  assert.match(text, /^\[on\]  case-management/m);
  assert.match(text, /^\[off\] tmf-api/m);
  assert.match(text, /Setup guide: packages\/case-management\/README\.md/);

  assert.match((await describeModules('crm-connectors')).error ?? '', /crm-connectors needs case-management/);
  assert.match((await describeModules('nope')).error ?? '', /Unknown module "nope"/);
});

test('main.ts modules prints the overview and fails on a selection that cannot load', () => {
  const run = (value: string) =>
    spawnSync(process.execPath, [main, 'modules'], { env: { ...process.env, SERVRY_MODULES: value }, encoding: 'utf8', timeout: 30_000 });
  const ok = run('case-management');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /SERVRY_MODULES: case-management/);
  assert.match(ok.stdout, /\[off\] crm-connectors/);
  const bad = run('tmf-api');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /Problem: tmf-api needs case-management/);
});

test('modules bring their part of the workspace, served only for loaded modules and only from their own folder', async (t) => {
  const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../web');
  const serve = async (selection: string) => {
    const p = await createPlatform({ ...(await testDb()), modules: await loadModules(selection) });
    t.after(() => p.close());
    const server = createServer(p, { dev: true, webRoot });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const full = await serve('case-management,crm-connectors');
  const js = await fetch(`${full}/modules/case-management/index.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /^text\/javascript/);
  assert.match(await js.text(), /export default function register\(kit\)/);
  assert.equal((await fetch(`${full}/modules/crm-connectors/index.js`)).status, 200);
  // No single-page fallback and no way out of the module's folder.
  assert.equal((await fetch(`${full}/modules/case-management/missing.js`)).status, 404);
  assert.equal((await fetch(`${full}/modules/case-management/`)).status, 404);
  assert.equal((await fetch(`${full}/modules/case-management/..%2f..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${full}/modules/case-management/..%2fsrc%2findex.ts`)).status, 404);
  assert.equal((await fetch(`${full}/modules/tmf-api/index.js`)).status, 404, 'a module without a web part');

  const engine = await serve('core');
  assert.equal((await fetch(`${engine}/modules/case-management/index.js`)).status, 404, 'a module that is not loaded');
  assert.equal((await fetch(`${engine}/app.js`)).status, 200);
});

test('/api/meta says which modules have a web part', async (t) => {
  const p = await createPlatform({ ...(await testDb()), modules: await loadModules('case-management') });
  t.after(() => p.close());
  await p.seed();
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const meta = (await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/meta`, { headers: { 'x-servry-user': 'u-fatima' } })).json()) as {
    modules: { name: string; web: string | null }[];
  };
  assert.deepEqual(
    meta.modules.map((m) => [m.name, m.web]),
    [
      ['core', null],
      ['case-management', '/modules/case-management/index.js'],
    ],
  );
});
