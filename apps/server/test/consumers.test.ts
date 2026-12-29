// SPDX-License-Identifier: AGPL-3.0-or-later
// Consumers as customers (T35): a customer without an organisation. The account is optional on contacts, cases
// and contracts; a consumer sees only their own cases and contact, and their first case creates their contact.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

async function setup(t: { after: (fn: () => void) => void }) {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule] });
  await p.seed();
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'x-servry-user': user, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  // Two consumers: fictional people without an organisation.
  for (const [id, name] of [['u-noah', 'Noah de Wit'], ['u-mila', 'Mila Bakker']]) {
    await p.records.create(SYSTEM_SUBJECT, 'user', { id, name, email: `${id.slice(2)}@consumer.test`, kind: 'customer' });
  }
  return { p, api };
}

test('A consumer reports a first case without an account; Servry creates their contact', async (t) => {
  const { p, api } = await setup(t);
  const created = await api('u-noah', 'POST', '/api/t/case', { subject: 'My modem keeps restarting', priority: '3' });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const c = (await p.records.load('case', created.json.id))!;
  assert.equal(c.account, null);
  assert.equal(c.channel, 'portal');
  const contact = (await p.records.load('contact', String(c.contact)))!;
  assert.equal(contact.user, 'u-noah');
  assert.equal(contact.account, null);
  assert.equal(contact.email, 'noah@consumer.test');
  // No contract: the default SLA policy gives deadlines.
  assert.ok(c.sla_policy);
  assert.ok(c.resolution_due);

  // A second case reuses the contact (the default fills it in); no new contact.
  const second = await api('u-noah', 'POST', '/api/t/case', { subject: 'Invoice question', priority: '4' });
  assert.equal(second.status, 201, JSON.stringify(second.json));
  assert.equal((await p.records.load('case', second.json.id))!.contact, contact.id);
  assert.equal((await p.records.find('contact', { user: 'u-noah' })).length, 1);
  // The web form sends empty fields as null: the consumer's own contact is filled in.
  const fromForm = await api('u-noah', 'POST', '/api/t/case', { subject: 'Form', priority: '3', account: null, contact: null, category: null });
  assert.equal(fromForm.status, 201, JSON.stringify(fromForm.json));
  assert.equal((await p.records.load('case', fromForm.json.id))!.contact, contact.id);
  // A business customer sending empty fields keeps their account.
  const linda = await api('u-linda', 'POST', '/api/t/case', { subject: 'Form', priority: '3', account: null, contact: null });
  assert.equal(linda.status, 201, JSON.stringify(linda.json));
  const lindaCase = (await p.records.load('case', linda.json.id))!;
  assert.ok(lindaCase.account && lindaCase.contact);
  await p.records.delete(SYSTEM_SUBJECT, 'case', fromForm.json.id);

  // The consumer sees their own cases and contact, nobody else's.
  const own = await api('u-noah', 'GET', '/api/t/case');
  assert.deepEqual(own.json.rows.map((r: any) => r.id).sort(), [created.json.id, second.json.id].sort());
  assert.deepEqual((await api('u-noah', 'GET', '/api/t/contact')).json.rows.map((r: any) => r.id), [contact.id]);
  assert.equal((await api('u-noah', 'GET', '/api/t/account')).json.total, 0);

  const other = await api('u-mila', 'POST', '/api/t/case', { subject: 'No signal', priority: '3' });
  assert.equal(other.status, 201);
  assert.equal((await api('u-mila', 'GET', `/api/t/case/${created.json.id}`)).status, 404);
  assert.equal((await api('u-mila', 'GET', '/api/t/case')).json.total, 1);
  assert.equal((await api('u-mila', 'GET', '/api/t/contact')).json.total, 1);
  // A business customer does not see consumers' cases either.
  assert.equal((await api('u-linda', 'GET', `/api/t/case/${created.json.id}`)).status, 404);

  // A consumer cannot attach a case to someone else's contact or to an account.
  const iris = (await p.records.find('contact', { user: 'u-mila' }))[0];
  assert.equal((await api('u-noah', 'POST', '/api/t/case', { subject: 'x', priority: '3', contact: iris.id })).status, 403);
  const account = (await p.records.find('account', {}))[0];
  assert.equal((await api('u-noah', 'POST', '/api/t/case', { subject: 'x', priority: '3', account: account.id })).status, 403);
  // Priority 1 stays with the service desk.
  assert.equal((await api('u-noah', 'POST', '/api/t/case', { subject: 'x', priority: '1' })).status, 403);
});

test('A case or contract needs an account or a contact; a personal contract sets the SLA', async (t) => {
  const { p, api } = await setup(t);
  const none = await api('u-anne', 'POST', '/api/t/case', { subject: 'Nobody', priority: '3' });
  assert.equal(none.status, 400);
  assert.match(JSON.stringify(none.json), /account or a contact/);

  const contact = await p.records.create(SYSTEM_SUBJECT, 'contact', { name: 'Noah de Wit', email: 'noah@consumer.test', user: 'u-noah' });
  await assert.rejects(p.records.create(SYSTEM_SUBJECT, 'contract', { name: 'Nothing', sla_policy: 'sla-goud' }), /account or a contact/);
  await p.records.create(SYSTEM_SUBJECT, 'contract', { name: 'Premium support', contact: contact.id, sla_policy: 'sla-goud' });

  const byAgent = await api('u-anne', 'POST', '/api/t/case', { subject: 'Router broken', priority: '2', contact: contact.id });
  assert.equal(byAgent.status, 201, JSON.stringify(byAgent.json));
  const c = (await p.records.load('case', byAgent.json.id))!;
  assert.equal(c.sla_policy, 'sla-goud');
  assert.ok(c.contract);
  // The consumer sees their own personal contract.
  assert.equal((await api('u-noah', 'GET', '/api/t/contract')).json.total, 1);
  assert.equal((await api('u-mila', 'GET', '/api/t/contract')).json.total, 0);
});
