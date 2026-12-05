// SPDX-License-Identifier: AGPL-3.0-or-later
// Contract and access tests for TMF621 Trouble Ticket v5 on cases. The requests follow the examples in the TMF621
// specification: create a ticket, search with filters and fields=, change the status, and add a note.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import type { ServryModule } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { tmfApiModule } from '../src/index.ts';
import { testDb } from '../../core/test/helpers/db.ts';

const BASE = '/tmf-api/troubleTicket/v5/troubleTicket';

/** A test-only role that may read cases, but only a few fields: hidden fields must not appear in TMF621. */
const auditModule: ServryModule = {
  name: 'test-audit',
  label: 'Test audit role',
  version: '0.0.0',
  dependsOn: ['case-management'],
  policies: [
    {
      id: 'test.case.auditor.read',
      description: 'Auditors see the number, subject and status of cases.',
      table: 'case',
      actions: ['read'],
      roles: ['auditor'],
      fields: { read: ['id', 'number', 'subject', 'status'] },
    },
  ],
};

async function start(t: { after: (fn: () => void) => void }) {
  let now = new Date('2026-11-30T10:00:00Z');
  const p = await Platform.create({
    ...(await testDb()),
    modules: [coreModule, caseManagementModule, tmfApiModule, auditModule],
    clock: () => now,
  });
  await p.seed();
  await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-audit', name: 'Audit Example', kind: 'staff', roles: ['auditor'] });
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (
    path: string,
    opts: { user?: string; method?: string; body?: unknown; type?: string } = {},
  ): Promise<{ status: number; json: any; headers: Headers }> => {
    const headers: Record<string, string> = {};
    if (opts.user) headers['x-servry-user'] = opts.user;
    if (opts.body !== undefined) headers['content-type'] = opts.type ?? 'application/json';
    const res = await fetch(base + path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
  };
  const advance = (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000));
  return { p, call, advance };
}

const ids = (list: { id: string }[]) => list.map((t) => t.id).sort();

test('Errors use the TMF Error resource, also without a login', async (t) => {
  const { call } = await start(t);
  const anon = await call(BASE);
  assert.equal(anon.status, 401);
  assert.deepEqual(anon.json, { code: '401', reason: 'Unauthorized', message: anon.json.message, status: '401', '@type': 'Error' });
  const missing = await call(`${BASE}/CS9999999`, { user: 'u-sam' });
  assert.equal(missing.status, 404);
  assert.equal(missing.json['@type'], 'Error');
  const bad = await call(BASE, { user: 'u-sam', method: 'POST', body: '{not json' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json['@type'], 'Error', 'an invalid body is reported in the TMF format as well');
  assert.equal((await call(`${BASE}?limit=-1`, { user: 'u-sam' })).status, 400);
  assert.equal((await call(`${BASE}?colour=red`, { user: 'u-sam' })).json.code, '400');
});

test('Retrieve a ticket: the case translated to TroubleTicket', async (t) => {
  const { call } = await start(t);
  const res = await call(`${BASE}/CS0000001`, { user: 'u-sam' });
  assert.equal(res.status, 200);
  const tt = res.json;
  assert.equal(tt.id, 'CS0000001');
  assert.equal(tt.href, `${BASE}/CS0000001`);
  assert.equal(tt['@type'], 'TroubleTicket');
  assert.equal(tt.status, 'inProgress');
  assert.ok(['Critical', 'High', 'Medium', 'Low'].includes(tt.priority));
  assert.equal(typeof tt.name, 'string');
  assert.equal(typeof tt.creationDate, 'string');
  assert.equal(typeof tt.lastUpdate, 'string');
  assert.equal(tt.channel['@type'], 'ChannelRef');
  const roles = tt.relatedParty.map((r: any) => [r.role, r.partyOrPartyRole.id, r.partyOrPartyRole['@referredType']]);
  assert.deepEqual(roles, [
    ['customer', 'a-bouw-zwolle', 'Organization'],
    ['reporter', 'c-pieter', 'Individual'],
  ]);
  assert.equal(tt.relatedParty[0].partyOrPartyRole.name, 'Bouwgroep Noord – Zwolle');
  assert.ok(tt.note.length >= 3, 'staff see comments and internal notes');
  assert.ok(tt.note.every((n: any) => n['@type'] === 'Note' && n.text && n.date));
  assert.ok(tt.statusChangeHistory.length >= 1);
  assert.equal(tt.statusChangeHistory.at(-1).status, 'inProgress');
  assert.equal(tt.statusChangeDate, tt.statusChangeHistory.at(-1).statusChangeDate);
});

test('List with filters, fields=, paging and the count headers', async (t) => {
  const { call } = await start(t);
  const all = await call(BASE, { user: 'u-sam' });
  assert.equal(all.status, 200);
  assert.equal(all.json.length, 8);
  assert.equal(all.headers.get('x-total-count'), '8');
  assert.equal(all.headers.get('x-result-count'), '8');

  const page = await call(`${BASE}?offset=2&limit=3&sort=id`, { user: 'u-sam' });
  assert.deepEqual(page.json.map((x: any) => x.id), ['CS0000003', 'CS0000004', 'CS0000005']);
  assert.equal(page.headers.get('x-total-count'), '8');
  assert.equal(page.headers.get('x-result-count'), '3');

  const open = await call(`${BASE}?status=acknowledged,inProgress&fields=status,name`, { user: 'u-sam' });
  assert.ok(open.json.length > 0);
  for (const tt of open.json) {
    assert.ok(['acknowledged', 'inProgress'].includes(tt.status));
    assert.deepEqual(Object.keys(tt).sort(), ['@type', 'href', 'id', 'name', 'status']);
  }
  const none = await call(`${BASE}?fields=none`, { user: 'u-sam' });
  assert.deepEqual(Object.keys(none.json[0]).sort(), ['@type', 'href', 'id']);

  const since = await call(`${BASE}?creationDate.gte=2099-01-01T00:00:00Z`, { user: 'u-sam' });
  assert.deepEqual(since.json, []);
  assert.equal(since.headers.get('x-total-count'), '0');
  assert.equal((await call(`${BASE}?status=held`, { user: 'u-sam' })).status, 400, 'statuses without a Servry equivalent are refused');
});

test('A customer sees only their own tickets, without internal notes', async (t) => {
  const { call } = await start(t);
  const pieter = await call(BASE, { user: 'u-pieter' });
  assert.deepEqual(ids(pieter.json), ['CS0000001', 'CS0000007']);
  assert.equal(pieter.headers.get('x-total-count'), '2');
  assert.equal((await call(`${BASE}/CS0000003`, { user: 'u-pieter' })).status, 404, 'another customer’s ticket does not exist');
  assert.equal((await call(`${BASE}/CS0000006`, { user: 'u-linda' })).status, 404, 'a confidential case stays hidden');
  const own = await call(`${BASE}/CS0000001`, { user: 'u-pieter' });
  assert.equal(own.status, 200);
  assert.ok(own.json.note.length >= 1);
  assert.ok(!own.json.note.some((n: any) => /sessieprobleem/.test(n.text)), 'internal notes are not shown');
  const filtered = await call(`${BASE}?id=CS0000003`, { user: 'u-pieter' });
  assert.deepEqual(filtered.json, [], 'filters cannot reach other tickets');
});

test('Fields the user may not read are left out', async (t) => {
  const { call } = await start(t);
  const res = await call(`${BASE}/CS0000001`, { user: 'u-audit' });
  assert.equal(res.status, 200);
  const keys = Object.keys(res.json);
  for (const hidden of ['description', 'priority', 'ticketType', 'channel', 'relatedParty', 'creationDate', 'expectedResolutionDate']) {
    assert.ok(!keys.includes(hidden), `'${hidden}' is hidden`);
  }
  assert.equal(res.json.name.length > 0, true);
  assert.equal(res.json.status, 'inProgress');
  assert.deepEqual(res.json.note ?? [], [], 'no access to notes');
  assert.equal((await call(`${BASE}?priority=High`, { user: 'u-audit' })).status, 403, 'no filtering on hidden fields');
});

test('Create a ticket (TMF621 example request)', async (t) => {
  const { call } = await start(t);
  const res = await call(BASE, {
    user: 'u-fatima',
    method: 'POST',
    body: {
      description: 'Customer complains that his internet connection is down since this morning',
      severity: 'Major',
      ticketType: 'incident',
      name: 'Internet down',
      priority: 'High',
      channel: { id: 'phone', '@type': 'ChannelRef' },
      relatedParty: [
        { role: 'customer', partyOrPartyRole: { id: 'a-zorg', '@type': 'PartyRef', '@referredType': 'Organization' }, '@type': 'RelatedPartyRefOrPartyRoleRef' },
        { role: 'reporter', partyOrPartyRole: { id: 'c-eva', '@type': 'PartyRef', '@referredType': 'Individual' }, '@type': 'RelatedPartyRefOrPartyRoleRef' },
      ],
      note: [{ id: '1', text: 'Router restarted, no change', '@type': 'Note' }],
      '@type': 'TroubleTicket',
    },
  });
  assert.equal(res.status, 201);
  const tt = res.json;
  assert.match(tt.id, /^CS\d{7}$/);
  assert.equal(res.headers.get('location'), tt.href);
  assert.equal(tt.name, 'Internet down');
  assert.equal(tt.priority, 'High');
  assert.equal(tt.ticketType, 'incident');
  assert.equal(tt.status, 'acknowledged');
  assert.equal(tt.channel.id, 'phone');
  assert.deepEqual(tt.relatedParty.map((r: any) => r.partyOrPartyRole.id), ['a-zorg', 'c-eva']);
  assert.equal(typeof tt.expectedResolutionDate, 'string', 'the SLA gives an expected resolution date');
  assert.deepEqual(tt.note.map((n: any) => n.text), ['Router restarted, no change']);
  assert.equal((await call(`${BASE}/${tt.id}`, { user: 'u-fatima' })).json.name, 'Internet down');

  const required = { description: 'x', severity: 'Minor', ticketType: 'question' };
  const unsupported = await call(BASE, { user: 'u-fatima', method: 'POST', body: { ...required, attachment: [] } });
  assert.equal(unsupported.status, 400, 'attributes Servry cannot store are refused instead of dropped');
  assert.match(unsupported.json.message, /attachment/);
});

test('Create requires description, severity and ticketType; a PATCH does not', async (t) => {
  const { call } = await start(t);
  const full = { name: 'Required fields', description: 'Line down', severity: 'Major', ticketType: 'incident' };
  for (const key of ['description', 'severity', 'ticketType'] as const) {
    const body: Record<string, unknown> = { ...full };
    delete body[key];
    const res = await call(BASE, { user: 'u-fatima', method: 'POST', body: { ...body, relatedParty: [{ role: 'customer', partyOrPartyRole: { id: 'a-zorg' } }] } });
    assert.equal(res.status, 400, `'${key}' is required`);
    assert.match(res.json.message, new RegExp(key));
    const blank = await call(BASE, { user: 'u-fatima', method: 'POST', body: { ...full, [key]: ' ', relatedParty: [{ role: 'customer', partyOrPartyRole: { id: 'a-zorg' } }] } });
    assert.equal(blank.status, 400, `'${key}' cannot be blank`);
  }
  const patch = await call(`${BASE}/CS0000002`, { user: 'u-sam', method: 'PATCH', body: { name: 'Only the name' }, type: 'application/merge-patch+json' });
  assert.equal(patch.status, 200, 'a partial update needs none of the create fields');
  assert.equal(patch.json.name, 'Only the name');
});

test('A long-running ticket keeps all its notes, and resending them adds none', async (t) => {
  const { p, call, advance } = await start(t);
  const caseId = (await p.records.find('case', { number: 'CS0000002' }))[0].id;
  const before = (await call(`${BASE}/CS0000002`, { user: 'u-sam' })).json.note.length;
  for (let i = 0; i < 205; i++) {
    advance(1);
    await p.records.create(SYSTEM_SUBJECT, 'case_note', { case: caseId, kind: 'comment', body: `Update ${i + 1}` });
  }
  const long = await call(`${BASE}/CS0000002`, { user: 'u-sam' });
  assert.equal(long.json.note.length, before + 205, 'notes beyond the first 200 are returned');
  assert.equal(long.json.note.at(-1).text, 'Update 205');

  const patch = (note: unknown[]) =>
    call(`${BASE}/CS0000002`, { user: 'u-sam', method: 'PATCH', body: { note }, type: 'application/merge-patch+json' });
  const once = await patch([...long.json.note, { text: 'One more' }]);
  assert.equal(once.status, 200);
  assert.equal(once.json.note.length, before + 206, 'only the note without an id is added');
  const repeat = await patch(once.json.note);
  assert.equal(repeat.json.note.length, before + 206, 'repeating the update adds nothing');
});

test('A customer creates a ticket only within their own permissions', async (t) => {
  const { call } = await start(t);
  const own = await call(BASE, { user: 'u-pieter', method: 'POST', body: { description: 'Printer offline\nSince the update.', severity: 'Minor', ticketType: 'question' } });
  assert.equal(own.status, 201);
  assert.equal(own.json.name, 'Printer offline', 'the name defaults to the first line of the description');
  assert.deepEqual(own.json.relatedParty.map((r: any) => r.partyOrPartyRole.id), ['a-bouw-zwolle', 'c-pieter']);
  const critical = await call(BASE, { user: 'u-pieter', method: 'POST', body: { description: 'Everything is down', severity: 'Critical', ticketType: 'incident', priority: 'Critical' } });
  assert.equal(critical.status, 403, 'customers cannot set priority 1');
  const foreign = await call(BASE, {
    user: 'u-pieter',
    method: 'POST',
    body: { description: 'x', severity: 'Minor', ticketType: 'question', relatedParty: [{ role: 'customer', partyOrPartyRole: { id: 'a-zorg' } }] },
  });
  assert.ok(foreign.status === 400 || foreign.status === 403, 'no tickets for another account');
  assert.equal((await call(BASE, { user: 'u-sam' })).json.length, 9, 'only the own ticket was created');
});

test('Change the status and add a note with a merge patch', async (t) => {
  const { call } = await start(t);
  const patch = (id: string, body: unknown, user = 'u-fatima', type = 'application/merge-patch+json') =>
    call(`${BASE}/${id}`, { user, method: 'PATCH', body, type });

  const pending = await patch('CS0000001', { status: 'pending', note: [{ text: 'Which browser do you use?' }] });
  assert.equal(pending.status, 200);
  assert.equal(pending.json.status, 'pending');
  assert.equal(pending.json.note.at(-1).text, 'Which browser do you use?');
  assert.equal(pending.json.statusChangeHistory.at(-1).status, 'pending');

  // Sending existing notes back (as a merge patch replaces the array) does not duplicate them.
  const again = await patch('CS0000001', { note: [...pending.json.note, { text: 'Second question' }] });
  assert.equal(again.json.note.length, pending.json.note.length + 1);

  // Resolving needs a resolution: TMF clients give it as statusChangeReason.
  assert.equal((await patch('CS0000001', { status: 'resolved' })).status, 400);
  const resolved = await patch('CS0000001', { status: 'resolved', statusChangeReason: 'Cleared the session cache' });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.json.status, 'resolved');
  assert.equal(typeof resolved.json.resolutionDate, 'string');

  // The customer closes the resolved ticket, but cannot change what only staff may change.
  assert.equal((await patch('CS0000001', { priority: 'Low' }, 'u-pieter')).status, 403);
  const closed = await patch('CS0000001', { status: 'closed' }, 'u-pieter');
  assert.equal(closed.status, 200);
  assert.equal(closed.json.status, 'closed');

  assert.equal((await patch('CS0000003', { status: 'closed' }, 'u-pieter')).status, 404, 'not someone else’s ticket');
  assert.equal((await patch('CS0000002', [{ op: 'replace', path: '/status', value: 'closed' }], 'u-sam', 'application/json-patch+json')).status, 415);
});

test('Delete only where the policy allows it', async (t) => {
  const { call } = await start(t);
  const created = await call(BASE, { user: 'u-sam', method: 'POST', body: { name: 'Duplicate', description: 'Duplicate ticket', severity: 'Minor', ticketType: 'question', relatedParty: [{ role: 'customer', partyOrPartyRole: { id: 'a-zorg' } }] } });
  assert.equal(created.status, 201);
  assert.equal((await call(`${BASE}/${created.json.id}`, { user: 'u-fatima', method: 'DELETE' })).status, 403, 'agents may not delete');
  assert.equal((await call(`${BASE}/${created.json.id}`, { user: 'u-sam', method: 'DELETE' })).status, 204);
  assert.equal((await call(`${BASE}/${created.json.id}`, { user: 'u-sam' })).status, 404);
});
