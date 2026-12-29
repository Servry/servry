// SPDX-License-Identifier: AGPL-3.0-or-later
// Customer data without Case Management: accounts, contacts and contracts, and who may see and change them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import { customerDataModule, findContactContract, findContract } from '../src/index.ts';
import { testDb } from '../../core/test/helpers/db.ts';

async function setup(t: { after: (fn: () => unknown) => void }) {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule], clock: () => new Date('2026-11-30T10:00:00Z') });
  t.after(() => p.close());
  await p.seed();
  const as = async (id: string) => (await p.subjectFor(id))!;
  const ids = async (user: string, table: string) => (await p.records.list(await as(user), table, { limit: 200 })).rows.map((r) => String(r.id)).sort();
  return { p, as, ids };
}

const refused = (e: any) => e.status === 403;

test('works without cases', async (t) => {
  const { p } = await setup(t);
  assert.deepEqual(p.modules.map((m) => m.name), ['core', 'customer-data']);
  assert.equal(p.schema.has('case'), false);
  for (const table of ['account', 'contact', 'contract']) assert.equal(p.schema.get(table).module, 'customer-data');
});

test('staff see every customer; customers see their own, and an administrator also the child accounts', async (t) => {
  const { ids } = await setup(t);
  assert.deepEqual(await ids('u-fatima', 'account'), ['a-bouw', 'a-bouw-zwolle', 'a-gemeente', 'a-zorg']);
  assert.deepEqual(await ids('u-pieter', 'account'), ['a-bouw-zwolle']);
  assert.deepEqual(await ids('u-linda', 'account'), ['a-bouw', 'a-bouw-zwolle']);
  assert.deepEqual(await ids('u-eva', 'contact'), ['c-eva']);
  assert.deepEqual(await ids('u-eva', 'contract'), ['k-zorg']);
});

test('customers never see internal notes on their account', async (t) => {
  const { p, as } = await setup(t);
  const own = await p.records.get(await as('u-eva'), 'account', 'a-zorg');
  assert.equal(own.name, 'Zorggroep Oost');
  assert.equal(own.notes, undefined);
  assert.equal((await p.records.get(await as('u-fatima'), 'account', 'a-zorg')).notes, 'Business-critical: rostering system');
});

test('only case managers change accounts and contracts', async (t) => {
  const { p, as } = await setup(t);
  await assert.rejects(async () => p.records.create(await as('u-fatima'), 'account', { name: 'X' }), refused);
  await assert.rejects(async () => p.records.update(await as('u-linda'), 'contract', 'k-bouw', { active: false }), refused);
  const account = await p.records.create(await as('u-sam'), 'account', { name: 'New customer' });
  const contract = await p.records.create(await as('u-sam'), 'contract', { name: 'Support', account: account.id, sla_policy: 'sla-goud' });
  assert.equal(contract.account, account.id);
});

test('a contract needs an account or a contact', async (t) => {
  const { p, as } = await setup(t);
  await assert.rejects(async () => p.records.create(await as('u-sam'), 'contract', { name: 'Loose', sla_policy: 'sla-goud' }), /needs an account or a contact/);
});

test('the contract that applies: the account itself, a parent that covers its children, or the contact', async (t) => {
  const { p } = await setup(t);
  assert.equal((await findContract(p, 'a-zorg', '2026-11-30'))?.id, 'k-zorg');
  assert.equal((await findContract(p, 'a-bouw-zwolle', '2026-11-30'))?.id, 'k-bouw');
  assert.equal(await findContract(p, 'a-zorg', '2030-01-01'), undefined, 'the contract has ended');
  await p.records.create(SYSTEM_SUBJECT, 'contract', { id: 'k-mark', name: 'Personal', contact: 'c-mark', sla_policy: 'sla-brons' });
  assert.equal((await findContactContract(p, 'c-mark', '2026-11-30'))?.id, 'k-mark');
});

test('A customer admin manages contacts within their own accounts, without granting admin rights', async (t) => {
  const { p, as } = await setup(t);
  const c = await p.records.create(await as('u-linda'), 'contact', { name: 'New Colleague', account: 'a-bouw-zwolle', email: 'collega@bouwgroep-noord.test' });
  assert.equal(c.account, 'a-bouw-zwolle');
  await assert.rejects(async () => await p.records.create(await as('u-linda'), 'contact', { name: 'X', account: 'a-zorg' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.create(await as('u-linda'), 'contact', { name: 'X', account: 'a-bouw', is_account_admin: true }), /may not fill in/);
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'contact', { name: 'X', account: 'a-bouw-zwolle' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.update(await as('u-linda'), 'contact', c.id, { account: 'a-zorg' }), (e: any) => e.status === 400 || e.status === 403);
});

test('the REST API serves customers, without any case table', async (t) => {
  const { p } = await setup(t);
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = { 'x-servry-user': 'u-sam', 'content-type': 'application/json' };

  const created = await fetch(`${base}/api/t/account`, { method: 'POST', headers, body: JSON.stringify({ name: 'Net Oost' }) });
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as { id: string };
  const contact = await fetch(`${base}/api/t/contact`, { method: 'POST', headers, body: JSON.stringify({ name: 'Ada', account: id }) });
  assert.equal(contact.status, 201);
  const list = (await (await fetch(`${base}/api/t/contact?filter=${encodeURIComponent(JSON.stringify({ account: id }))}`, { headers })).json()) as { total: number };
  assert.equal(list.total, 1);
  assert.equal((await fetch(`${base}/api/t/case`, { headers })).status, 404);

  const meta = (await (await fetch(`${base}/api/meta`, { headers })).json()) as { modules: { name: string; web: string | null }[]; tables: Record<string, unknown> };
  assert.deepEqual(meta.modules.map((m) => [m.name, m.web]), [['core', null], ['customer-data', '/modules/customer-data/index.js']]);
  assert.ok(meta.tables.account && meta.tables.contact && meta.tables.contract);
});
