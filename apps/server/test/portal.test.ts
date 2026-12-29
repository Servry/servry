// SPDX-License-Identifier: AGPL-3.0-or-later
// The requester portal (T19) at API level: what a requester can and cannot see and do. The portal page in the web
// workspace only calls these endpoints, so these tests pin down the portal's behaviour. No new permissions: every
// check below comes from the existing Case Management and Knowledge policies.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { knowledgeModule } from '@servry/knowledge';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

/** Internal case fields that never reach a requester. */
const INTERNAL = ['assignment_group', 'confidential', 'sla_policy', 'contract'];

async function setup(t: { after: (fn: () => void) => void }) {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, knowledgeModule] });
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
  // The two lists the portal page shows: open requests (including resolved ones awaiting confirmation) and closed ones.
  const portalLists = async (user: string) => {
    const list = async (statuses: string[]) => {
      const q = new URLSearchParams({ filter: JSON.stringify({ status: { $in: statuses } }), sort: 'updated_at', order: 'desc', limit: '50' });
      const r = await api(user, 'GET', `/api/t/case?${q}`);
      assert.equal(r.status, 200);
      return r.json.rows as any[];
    };
    return { open: await list(['new', 'in_progress', 'awaiting_customer', 'resolved']), closed: await list(['closed', 'cancelled']) };
  };
  return { p, api, portalLists };
}

test('a requester sees only their own cases, without internal fields', async (t) => {
  const { p, api, portalLists } = await setup(t);
  // A confidential case of Pieter's own stays hidden from him.
  const secret = await p.records.create(SYSTEM_SUBJECT, 'case', {
    subject: 'Disciplinary matter',
    account: 'a-bouw-zwolle',
    contact: 'c-pieter',
    priority: '3',
    confidential: true,
  });

  const { open, closed } = await portalLists('u-pieter');
  assert.ok(open.length > 0 && closed.length > 0, 'the sample data gives Pieter open and closed cases');
  for (const row of [...open, ...closed]) {
    assert.equal(row.contact, 'c-pieter');
    for (const f of INTERNAL) assert.ok(!(f in row), `${f} is not shown to a requester`);
  }
  assert.ok(![...open, ...closed].some((r) => r.id === secret.id));
  assert.equal((await api('u-pieter', 'GET', `/api/t/case/${secret.id}`)).status, 404);

  // Eva works for another organisation: none of Pieter's cases, and his cases are not found for her.
  const eva = await portalLists('u-eva');
  assert.ok([...eva.open, ...eva.closed].every((r) => r.account === 'a-zorg'));
  assert.equal((await api('u-eva', 'GET', `/api/t/case/${open[0].id}`)).status, 404);

  // The table description the workspace builds its forms from leaves the internal fields out too.
  const meta = (await api('u-pieter', 'GET', '/api/meta')).json;
  assert.equal(meta.tables.case.canCreate, true);
  for (const f of INTERNAL) assert.ok(!meta.tables.case.readable.includes(f), `${f} is not readable for a requester`);
  // Staff-only tables are not in the requester's workspace at all.
  assert.equal(meta.tables.group_member, undefined);
});

test('a customer administrator sees every case of their organisation, but nothing confidential', async (t) => {
  const { p, portalLists } = await setup(t);
  await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Hidden', account: 'a-bouw', contact: 'c-linda', priority: '3', confidential: true });
  const { open, closed } = await portalLists('u-linda');
  const rows = [...open, ...closed];
  assert.ok(rows.some((r) => r.contact === 'c-pieter'), 'Linda also sees the cases of colleagues');
  assert.ok(rows.every((r) => r.account === 'a-bouw' || r.account === 'a-bouw-zwolle'));
  assert.ok(!rows.some((r) => r.subject === 'Hidden'));
});

test('a requester reports a case only for their own organisation and never at priority 1', async (t) => {
  const { api } = await setup(t);
  const ok = await api('u-pieter', 'POST', '/api/t/case', { subject: 'Laptop will not start', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '3' });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.status, 'new');
  assert.equal((await api('u-pieter', 'GET', `/api/t/case/${ok.json.id}`)).status, 200);

  const other = await api('u-pieter', 'POST', '/api/t/case', { subject: 'x', account: 'a-zorg', contact: 'c-pieter', priority: '3' });
  assert.equal(other.status, 403);
  const p1 = await api('u-pieter', 'POST', '/api/t/case', { subject: 'x', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '1' });
  assert.equal(p1.status, 403);
  const internal = await api('u-pieter', 'POST', '/api/t/case', { subject: 'x', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '3', assignment_group: 'g-support' });
  assert.equal(internal.status, 403);
  assert.match(internal.json.error, /assignment_group/);
});

test('in the conversation a requester sees and posts replies only, never internal notes', async (t) => {
  const { p, api } = await setup(t);
  const c = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'VPN drops', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '3' });
  assert.equal((await api('u-anne', 'POST', '/api/t/case_note', { case: c.id, kind: 'work_note', body: 'Probably the old client.' })).status, 201);
  assert.equal((await api('u-anne', 'POST', '/api/t/case_note', { case: c.id, kind: 'comment', body: 'Which version do you use?' })).status, 201);

  const reply = await api('u-pieter', 'POST', '/api/t/case_note', { case: c.id, body: 'Version 4.2.' });
  assert.equal(reply.status, 201);
  assert.equal(reply.json.kind, 'comment');
  assert.equal((await api('u-pieter', 'POST', '/api/t/case_note', { case: c.id, kind: 'work_note', body: 'sneaky' })).status, 403);

  const q = new URLSearchParams({ filter: JSON.stringify({ case: c.id }), sort: 'created_at', order: 'asc' });
  const notes = (await api('u-pieter', 'GET', `/api/t/case_note?${q}`)).json.rows as any[];
  assert.deepEqual(notes.map((n) => n.body).sort(), ['Version 4.2.', 'Which version do you use?']);
  assert.ok(notes.every((n) => n.kind === 'comment'));

  // Not on someone else's case.
  const theirs = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Roster', account: 'a-zorg', contact: 'c-eva', priority: '3' });
  assert.equal((await api('u-pieter', 'POST', '/api/t/case_note', { case: theirs.id, body: 'hello' })).status, 403);
});

test('a requester may close a resolved case but not change its priority', async (t) => {
  const { p, api } = await setup(t);
  const c = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Mailbox full', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '3' });
  assert.equal((await api('u-pieter', 'PATCH', `/api/t/case/${c.id}`, { priority: '2' })).status, 403);
  await p.records.update(SYSTEM_SUBJECT, 'case', String(c.id), { status: 'resolved', resolution_notes: 'Archived old mail.' });
  const closed = await api('u-pieter', 'PATCH', `/api/t/case/${c.id}`, { status: 'closed' });
  assert.equal(closed.status, 200);
  assert.equal(closed.json.status, 'closed');
  // Closed cases are locked.
  assert.equal((await api('u-pieter', 'PATCH', `/api/t/case/${c.id}`, { description: 'more' })).status, 403);
});

test('the knowledge search in the portal finds only published public articles', async (t) => {
  const { api } = await setup(t);
  const all = (await api('u-pieter', 'GET', '/api/t/kb_article?limit=100')).json.rows as any[];
  assert.deepEqual(all.map((a) => a.id), ['kb-portal-password']);
  assert.ok(all.every((a) => a.status === 'published' && a.audience === 'public'));
  const found = (await api('u-pieter', 'GET', `/api/t/kb_article?${new URLSearchParams({ q: 'password', limit: '8' })}`)).json.rows as any[];
  assert.deepEqual(found.map((a) => a.id), ['kb-portal-password']);
  // An internal article and a draft are not found, not even by id.
  assert.equal((await api('u-pieter', 'GET', '/api/t/kb_article/kb-p1-escalation')).status, 404);
  assert.equal((await api('u-pieter', 'GET', '/api/t/kb_article/kb-printer-draft')).status, 404);
  const staff = (await api('u-anne', 'GET', '/api/t/kb_article?limit=100')).json.rows as any[];
  assert.ok(staff.length > all.length, 'staff see more, so the filter really comes from the policies');
});

test('a requester cannot write knowledge articles or reach internal case data through other tables', async (t) => {
  const { api } = await setup(t);
  assert.equal((await api('u-pieter', 'POST', '/api/t/kb_article', { title: 'x', body: 'y' })).status, 403);
  // A table without a read policy for requesters lists nothing.
  const members = await api('u-pieter', 'GET', '/api/t/group_member');
  assert.ok(members.status === 403 || members.json.rows.length === 0);
});
