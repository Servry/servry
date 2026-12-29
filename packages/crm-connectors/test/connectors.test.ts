// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttp, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import type { ServryModule } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { CrmSync, applyBatch, crmConnectorsModule, fetchBatch } from '../src/index.ts';
import { testDb } from '../../core/test/helpers/db.ts';

async function setup() {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, crmConnectorsModule], clock: () => new Date('2026-11-30T10:00:00Z') });
  await p.seed();
  return p;
}

const tiers = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };

async function listen(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('Synchronisation creates accounts, hierarchy, contacts and SLA contracts, and is idempotent', async () => {
  const p = await setup();
  const batch = {
    accounts: [
      { external_id: '100', name: 'Transport Zuid', sla_tier: 'gold' },
      { external_id: '101', name: 'Transport Zuid – Venlo', parent_external_id: '100' },
    ],
    contacts: [{ external_id: 'p1', name: 'Noor Hendriks', email: 'noor@transport-zuid.test', account_external_id: '101' }],
  };
  const first = await new CrmSync(p, 'test-crm', tiers).apply(batch);
  assert.deepEqual(first.errors, []);
  assert.equal(first.created, 4, '2 accounts, 1 SLA contract, 1 contact');
  const parent = (await p.records.find('account', { external_source: 'test-crm', external_id: '100' }))[0];
  const child = (await p.records.find('account', { external_source: 'test-crm', external_id: '101' }))[0];
  assert.equal(child.parent, parent.id);
  const contract = (await p.records.find('contract', { external_source: 'test-crm', external_id: 'tier:100' }))[0];
  assert.equal(contract.sla_policy, 'sla-goud');
  assert.equal(contract.covers_child_accounts, true);

  const again = await new CrmSync(p, 'test-crm', tiers).apply(batch);
  assert.equal(again.created, 0);
  assert.equal(again.updated, 0);

  // A case for the child account gets the SLA level from the CRM
  const c = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Track & trace does not work', account: child.id, priority: '1' });
  assert.equal((await p.records.load('case', c.id))!.sla_policy, 'sla-goud');

  // Level changes in the CRM → contract is updated; level removed → contract deactivated
  await new CrmSync(p, 'test-crm', tiers).apply({ accounts: [{ external_id: '100', name: 'Transport Zuid', sla_tier: 'silver' }] });
  assert.equal((await p.records.load('contract', contract.id))!.sla_policy, 'sla-zilver');
  const removed = await new CrmSync(p, 'test-crm', tiers).apply({ accounts: [{ external_id: '100', name: 'Transport Zuid', sla_tier: null }] });
  assert.equal(removed.deactivated, 1);
  assert.equal((await p.records.load('contract', contract.id))!.active, false);

  const unknown = await new CrmSync(p, 'test-crm', tiers).apply({ accounts: [{ external_id: '100', name: 'Transport Zuid', sla_tier: 'platinum' }] });
  assert.match(unknown.errors.join(), /unknown SLA tier 'platinum'/);
});

test('JSON/REST connector follows pagination, sends the token and refuses other domains', async (t) => {
  const seen: string[] = [];
  const crm = createHttp((req, res) => {
    seen.push(String(req.headers.authorization));
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/companies') {
      res.end(JSON.stringify({ results: [{ id: 'A', props: { name: 'Alfa BV', tier: 'gold' } }], paging: { next: '/v1/companies?page=2' } }));
    } else if (req.url === '/v1/companies?page=2') {
      res.end(JSON.stringify({ results: [{ id: 'B', props: { name: 'Beta BV', tier: 'bronze' } }], paging: {} }));
    } else if (req.url === '/v1/evil') {
      res.end(JSON.stringify({ results: [], paging: { next: 'http://example.invalid/steal' } }));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  const base = await listen(crm);
  t.after(() => crm.close());

  const mapping = {
    accounts: { path: 'companies', items: 'results', next: 'paging.next', fields: { external_id: 'id', name: 'props.name', sla_tier: 'props.tier' } },
  };
  const batch = await fetchBatch({ base_url: `${base}/v1`, secret_env: 'SERVRY_CRM_TEST', mapping }, { SERVRY_CRM_TEST: 's3cret' });
  assert.deepEqual(batch.accounts, [
    { external_id: 'A', name: 'Alfa BV', sla_tier: 'gold' },
    { external_id: 'B', name: 'Beta BV', sla_tier: 'bronze' },
  ]);
  assert.deepEqual(seen, ['Bearer s3cret', 'Bearer s3cret']);

  await assert.rejects(
    fetchBatch({ base_url: `${base}/v1`, mapping: { accounts: { path: 'evil', items: 'results', next: 'paging.next', fields: {} } } }),
    /another domain/,
  );
  await assert.rejects(fetchBatch({ base_url: `${base}/v1`, secret_env: 'HOME', mapping }), /SERVRY_CRM_/);
  await assert.rejects(fetchBatch({ base_url: 'file:///etc/passwd', mapping }), /http/);
});

test('Webhook: only with a valid push token, data through the connector mapping', async (t) => {
  const p = await setup();
  const server = createServer(p, { dev: true });
  const base = await listen(server);
  t.after(() => server.close());

  const asAdmin = { 'x-servry-user': 'u-anne', 'content-type': 'application/json' };
  const denied = await fetch(`${base}/api/connectors/crm-demo/push-token`, { method: 'POST', headers: { 'x-servry-user': 'u-fatima' } });
  assert.equal(denied.status, 403);
  const { token } = await (await fetch(`${base}/api/connectors/crm-demo/push-token`, { method: 'POST', headers: asAdmin })).json();
  assert.match(token, /^servry_push_/);

  const payload = {
    accounts: [{ id: 'X1', company: 'Kwekerij De Linde', supportTier: 'silver', industry: 'Horticulture' }],
    contacts: [{ id: 'P9', fullName: 'Sanne Kok', email: 'sanne@delinde.test', companyId: 'X1' }],
  };
  const bad = await fetch(`${base}/api/connectors/crm-demo/push`, {
    method: 'POST',
    headers: { authorization: 'Bearer wrong', 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(bad.status, 401);
  const none = await fetch(`${base}/api/connectors/does-not-exist/push`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
  assert.equal(none.status, 401);

  const ok = await fetch(`${base}/api/connectors/crm-demo/push`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(ok.status, 200);
  const result = await ok.json();
  assert.equal(result.created, 3);
  const account = (await p.records.find('account', { external_source: 'demo-crm', external_id: 'X1' }))[0];
  assert.equal(account.name, 'Kwekerij De Linde');
  assert.equal((await p.records.find('contract', { account: account.id }))[0].sla_policy, 'sla-zilver');
  const connector = (await p.records.load('crm_connector', 'crm-demo'))!;
  assert.equal(connector.last_result.created, 3);

  // An agent does not see the connector (administrators only)
  const asAgent = await fetch(`${base}/api/t/crm_connector`, { headers: { 'x-servry-user': 'u-fatima' } });
  assert.equal((await asAgent.json()).total, 0);
});

test('Webhook accepts CloudEvents: structured and binary mode (as Knative, Argo Events and Dapr deliver them)', async (t) => {
  const p = await setup();
  const server = createServer(p, { dev: true });
  const base = await listen(server);
  t.after(() => server.close());
  const { token } = await (
    await fetch(`${base}/api/connectors/crm-demo/push-token`, { method: 'POST', headers: { 'x-servry-user': 'u-anne' } })
  ).json();
  const push = (headers: Record<string, string>, body: unknown) =>
    fetch(`${base}/api/connectors/crm-demo/push`, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify(body) });

  const structured = await push(
    { 'content-type': 'application/cloudevents+json' },
    { specversion: '1.0', id: 'ev-1', source: 'urn:crm:demo', type: 'com.example.crm.accounts', data: { accounts: [{ id: 'CE1', company: 'Bakkerij Structured' }] } },
  );
  assert.equal(structured.status, 200);
  assert.equal((await p.records.find('account', { external_source: 'demo-crm', external_id: 'CE1' }))[0].name, 'Bakkerij Structured');

  const binary = await push(
    { 'content-type': 'application/json', 'ce-specversion': '1.0', 'ce-id': 'ev-2', 'ce-source': 'urn:crm:demo', 'ce-type': 'com.example.crm.accounts' },
    { accounts: [{ id: 'CE2', company: 'Bakkerij Binary' }] },
  );
  assert.equal(binary.status, 200);
  assert.equal((await p.records.find('account', { external_source: 'demo-crm', external_id: 'CE2' }))[0].name, 'Bakkerij Binary');

  const invalid = await push({ 'content-type': 'application/cloudevents+json' }, { specversion: '1.0', data: {} });
  assert.equal(invalid.status, 400);
});

test('A transient database error retries the whole batch; the stored result matches what was committed', async () => {
  // A hook that fails once with a retryable error, as a serialization conflict or deadlock would.
  let failures = 0;
  const flaky: ServryModule = {
    name: 'flaky',
    label: 'Flaky',
    version: '0',
    dependsOn: ['case-management'],
    hooks: {
      contact: {
        beforeCreate: () => {
          if (failures-- > 0) throw Object.assign(new Error('could not serialize access'), { retryable: true });
        },
      },
    },
  };
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, crmConnectorsModule, flaky] });
  await p.seed();
  failures = 1;
  const connector = (await p.records.load('crm_connector', 'crm-demo'))!;
  const batch = {
    accounts: [{ external_id: '200', name: 'Haven Oost', sla_tier: 'gold' }],
    contacts: [{ external_id: 'q1', name: 'Ilse Kok', email: 'ilse@haven-oost.test', account_external_id: '200' }],
  };
  const result = await applyBatch(p, connector, batch, 'push');
  assert.equal(failures, -1, 'the hook failed once and then succeeded');
  assert.deepEqual(result.errors, [], 'the transient error is not reported as a rejected item');
  assert.equal(result.created, 3, 'account, SLA contract and contact, counted once');
  assert.equal((await p.records.find('account', { external_source: 'demo-crm', external_id: '200' })).length, 1);
  assert.equal((await p.records.find('contact', { external_source: 'demo-crm', external_id: 'q1' })).length, 1);
  const stored = (await p.records.load('crm_connector', 'crm-demo'))!;
  assert.deepEqual(stored.last_result, { kind: 'push', ...result });
  const syncs = (await p.store.all(`SELECT "id" FROM "_timeline" WHERE "table_name" = 'crm_connector' AND "kind" = 'sync'`)).length;
  assert.equal(syncs, 1, 'one sync entry in the timeline');
  await p.close();
});

// Carried over from #23 (independent review of #24): counts and events must match the committed accounts.
test('Batch retry commits each valid account and its event once; a rejected item is not counted', async (t) => {
  const p = await Platform.create({
    ...(await testDb()),
    events: { enabled: true },
    modules: [coreModule, customerDataModule, caseManagementModule, crmConnectorsModule],
    clock: () => new Date('2026-11-30T10:00:00Z'),
  });
  await p.seed();
  t.after(() => p.close());
  const connector = (await p.records.load('crm_connector', 'crm-demo'))!;
  const original = p.records.find.bind(p.records);
  let attempts = 0;
  t.mock.method(p.records, 'find', async (...args: Parameters<typeof original>) => {
    if (args[0] === 'account' && args[1]?.external_id === 'second' && ++attempts === 1) {
      throw Object.assign(new Error('temporary database conflict'), { retryable: true });
    }
    return original(...args);
  });
  const result = await applyBatch(
    p,
    connector,
    { accounts: [{ external_id: 'first', name: 'First example' }, { external_id: 'invalid' }, { external_id: 'second', name: 'Second example' }] },
    'push',
  );
  assert.equal(attempts, 2);
  assert.equal(result.created, 2, 'the invalid account is not counted as created');
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /account invalid/);
  const rows = await original('account', { external_source: connector.source });
  assert.deepEqual(rows.map((r) => r.external_id).sort(), ['first', 'second']);
  const events = await p.store.all(`SELECT "subject" FROM "_outbox" WHERE "type" = ?`, ['io.servry.account.created']);
  assert.deepEqual(events.map((e) => e.subject).sort(), rows.map((r) => 'account/' + r.id).sort());
  const saved = await p.records.load('crm_connector', connector.id);
  assert.deepEqual(saved?.last_result, { kind: 'push', ...result });
});

test('CRM external ids match exactly in every database: a trailing space or other case is another id', async (t) => {
  const p = await setup();
  t.after(() => p.close());
  const connector = (await p.records.load('crm_connector', 'crm-demo'))!;
  const batch = {
    accounts: [
      { external_id: 'EXT-9', name: 'Exact' },
      { external_id: 'EXT-9 ', name: 'Trailing space' },
      { external_id: 'ext-9', name: 'Lower case' },
    ],
  };
  const first = await applyBatch(p, connector, batch, 'push');
  assert.deepEqual(first.errors, []);
  const names = async (external_id: string) =>
    (await p.records.find('account', { external_source: 'demo-crm', external_id })).map((a) => String(a.name));
  assert.deepEqual(await names('EXT-9'), ['Exact']);
  assert.deepEqual(await names('EXT-9 '), ['Trailing space']);
  assert.deepEqual(await names('ext-9'), ['Lower case']);
  // A second run finds each account again by its own id and creates nothing new.
  const again = await applyBatch(p, connector, batch, 'push');
  assert.equal(again.created, 0);
  assert.equal((await p.records.find('account', { external_source: 'demo-crm' })).filter((a) => /^ext-9 ?$/i.test(String(a.external_id))).length, 3);
});

test('Incremental pull: asks only for changes since the previous pull; full=true and the page limit keep it safe', async (t) => {
  const seen: string[] = [];
  let endless = false;
  const crm = createHttp((req, res) => {
    const url = new URL(req.url ?? '/', 'http://crm.test');
    seen.push(url.search);
    res.setHeader('content-type', 'application/json');
    const page = Number(url.searchParams.get('page') ?? '1');
    const next = endless ? `/v1/companies?page=${page + 1}` : null;
    res.end(JSON.stringify({ results: [{ id: `C${page}`, name: `Company ${page}` }], next }));
  });
  const crmBase = await listen(crm);
  t.after(() => crm.close());

  const p = await setup();
  await p.records.create(SYSTEM_SUBJECT, 'crm_connector', {
    id: 'crm-inc',
    name: 'Incremental CRM',
    kind: 'json_rest',
    source: 'inc-crm',
    base_url: `${crmBase}/v1`,
    mapping: { accounts: { path: 'companies', items: 'results', next: 'next', since: 'updated_after', fields: { external_id: 'id', name: 'name' } } },
  });
  const server = createServer(p, { dev: true });
  const base = await listen(server);
  t.after(() => server.close());
  const sync = (query = '') =>
    fetch(`${base}/api/connectors/crm-inc/sync${query}`, { method: 'POST', headers: { 'x-servry-user': 'u-anne' } });

  // First pull: everything, and the cursor is set to the moment it started
  assert.equal((await sync()).status, 200);
  assert.deepEqual(seen, ['']);
  assert.equal((await p.records.load('crm_connector', 'crm-inc'))!.pull_cursor, '2026-11-30T10:00:00.000Z');

  // Next pull: only changes since the cursor, minus a five-minute margin for clock differences
  assert.equal((await sync()).status, 200);
  assert.equal(seen[1], '?updated_after=2026-11-30T09%3A55%3A00.000Z');

  // full=true fetches everything again
  assert.equal((await sync('?full=true')).status, 200);
  assert.equal(seen[2], '');
  assert.equal((await sync('?full=yes')).status, 400);

  // A pull that stops at the page limit reports it and leaves the cursor, so the next pull fetches the rest
  await p.records.update(SYSTEM_SUBJECT, 'crm_connector', 'crm-inc', { pull_cursor: '2026-11-29T00:00:00.000Z' });
  endless = true;
  const limited = await (await sync()).json();
  assert.match(limited.errors.join(), /accounts: stopped after 100 pages/);
  assert.equal((await p.records.load('crm_connector', 'crm-inc'))!.pull_cursor, '2026-11-29T00:00:00.000Z');
  assert.equal((await p.records.find('account', { external_source: 'inc-crm', external_id: 'C100' })).length, 1);
});

test('A since parameter name that is not a plain name is refused', async () => {
  await assert.rejects(
    fetchBatch({ base_url: 'http://127.0.0.1:9/v1', mapping: { accounts: { path: 'x', since: 'a=b&c', fields: {} } } }),
    /query parameter name/,
  );
});

test('Lookup (T36): search the CRM from a reference field and take a record over, with the create permission', async (t) => {
  const calls: string[] = [];
  const crm = createHttp((req, res) => {
    const url = new URL(req.url ?? '/', 'http://crm.test');
    calls.push(`${url.pathname}${url.search}`);
    res.setHeader('content-type', 'application/json');
    const q = (url.searchParams.get('name') ?? '').toLowerCase();
    const people = [
      { id: 'P1', fullName: 'Jade Smit', mail: 'jade@consumer.test' },
      { id: 'P2', fullName: 'Jaap de Vries', mail: 'jaap@consumer.test' },
    ].filter((x) => x.fullName.toLowerCase().includes(q));
    res.end(JSON.stringify({ data: people }));
  });
  const crmBase = await listen(crm);
  t.after(() => crm.close());

  const p = await setup();
  await p.records.create(SYSTEM_SUBJECT, 'crm_connector', {
    id: 'crm-search',
    name: 'Consumer CRM',
    kind: 'json_rest',
    source: 'consumer-crm',
    base_url: `${crmBase}/api`,
    mapping: {
      contacts: { path: 'people', search: { path: 'people/search', param: 'name', items: 'data' }, fields: { external_id: 'id', name: 'fullName', email: 'mail' } },
    },
  });
  const server = createServer(p, { dev: true });
  const base = await listen(server);
  t.after(() => server.close());
  const as = (user: string, method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, { method, headers: { 'x-servry-user': user, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

  // A case manager may create contacts, so may search and take over.
  const found = await (await as('u-sam', 'GET', '/api/connectors/lookup?table=contact&q=ja')).json();
  assert.deepEqual(found.failed, []);
  assert.deepEqual(found.results.map((r: any) => [r.external_id, r.name, r.email, r.existing]), [
    ['P1', 'Jade Smit', 'jade@consumer.test', null],
    ['P2', 'Jaap de Vries', 'jaap@consumer.test', null],
  ]);
  assert.equal(calls[0], '/api/people/search?name=ja');

  const taken = await as('u-sam', 'POST', '/api/connectors/crm-search/import', { table: 'contact', q: 'ja', external_id: 'P1' });
  assert.equal(taken.status, 200, await taken.clone().text());
  const { id, created } = await taken.json();
  assert.equal(created, true);
  const contact = (await p.records.load('contact', id))!;
  assert.deepEqual([contact.name, contact.email, contact.account, contact.external_source], ['Jade Smit', 'jade@consumer.test', null, 'consumer-crm']);
  // Found again, it is marked as already in Servry; taking it over twice creates nothing new.
  const again = await (await as('u-sam', 'GET', '/api/connectors/lookup?table=contact&q=jade')).json();
  assert.equal(again.results[0].existing, id);
  assert.equal((await (await as('u-sam', 'POST', '/api/connectors/crm-search/import', { table: 'contact', q: 'jade', external_id: 'P1' })).json()).id, id);

  // What is stored comes from the CRM: an id the search does not return is refused.
  assert.equal((await as('u-sam', 'POST', '/api/connectors/crm-search/import', { table: 'contact', q: 'jade', external_id: 'P2' })).status, 404);
  // An agent may not create contacts, so may not search or take over; a customer neither.
  assert.equal((await as('u-fatima', 'GET', '/api/connectors/lookup?table=contact&q=ja')).status, 403);
  assert.equal((await as('u-fatima', 'POST', '/api/connectors/crm-search/import', { table: 'contact', q: 'ja', external_id: 'P2' })).status, 403);
  assert.equal((await as('u-linda', 'GET', '/api/connectors/lookup?table=contact&q=ja')).status, 403);
  // Only accounts and contacts, and a sensible search text.
  assert.equal((await as('u-sam', 'GET', '/api/connectors/lookup?table=user&q=ja')).status, 400);
  assert.equal((await as('u-sam', 'GET', '/api/connectors/lookup?table=contact&q=j')).status, 400);
});
