// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF621 hub: subscribe, receive notifications, unsubscribe; access checks at delivery; callback security.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HubDispatcher, checkCallback, isBlockedAddress, isLoopbackAddress, setHubSecurity } from '../src/index.ts';
import { start } from './helpers/server.ts';

const TT = '/tmf-api/troubleTicket/v5/troubleTicket';
const HUB = '/tmf-api/troubleTicket/v5/hub';
const merge = 'application/merge-patch+json';
const open = { allowHttp: true, allowPrivate: true };

interface Received {
  path: string;
  body: any;
}

/** A listener that records every notification; `fail` makes the next n requests answer 500. */
async function receiver(t: { after: (fn: () => void) => void }) {
  const got: Received[] = [];
  const state = { fail: 0 };
  const server = createServer((req: IncomingMessage, res) => {
    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', () => {
      if (state.fail > 0) {
        state.fail--;
        res.writeHead(500).end();
        return;
      }
      got.push({ path: req.url ?? '', body: JSON.parse(text) });
      res.writeHead(201).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { got, state, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/tmf` };
}

async function setup(t: { after: (fn: () => void) => void }) {
  setHubSecurity(open);
  t.after(() => setHubSecurity(null));
  const env = await start(t);
  const rx = await receiver(t);
  const hub = new HubDispatcher(env.p);
  const subscribe = async (user: string, query?: string) => {
    const res = await env.call(HUB, { user, method: 'POST', body: { callback: rx.url, ...(query ? { query } : {}) } });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    return res.json;
  };
  return { ...env, rx, hub, subscribe };
}

const types = (got: Received[]) => got.map((g) => g.body.eventType);

test('Subscribe, receive TMF621 notifications and unsubscribe', async (t) => {
  const { call, rx, hub, subscribe } = await setup(t);
  const sub = await subscribe('u-sam');
  assert.equal(sub['@type'], 'Hub');
  assert.equal(sub.callback, rx.url);
  assert.equal((await call(`${HUB}/${sub.id}`, { user: 'u-sam' })).json.id, sub.id);
  assert.equal((await call(`${HUB}/${sub.id}`, { user: 'u-fatima' })).status, 404, 'someone else’s subscription is invisible');

  const created = await call(TT, {
    user: 'u-fatima',
    method: 'POST',
    body: { name: 'Line down', description: 'Line down', severity: 'Major', ticketType: 'incident', relatedParty: [{ role: 'customer', partyOrPartyRole: { id: 'a-zorg' } }] },
  });
  const id = created.json.id;
  await call(`${TT}/${id}`, { user: 'u-fatima', method: 'PATCH', type: merge, body: { status: 'inProgress' } });
  await call(`${TT}/${id}`, { user: 'u-fatima', method: 'PATCH', type: merge, body: { name: 'Line down in Zwolle' } });
  await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { note: [{ text: 'Engineer on the way' }] } });
  // A change that is rolled back sends nothing.
  assert.equal((await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { status: 'resolved' } })).status, 400);
  assert.equal((await hub.flush()).delivered, 4);
  await call(`${TT}/${id}`, { user: 'u-sam', method: 'DELETE' });
  assert.equal((await hub.flush()).delivered, 1);

  assert.deepEqual(types(rx.got), [
    'TroubleTicketCreateEvent',
    'TroubleTicketStatusChangeEvent',
    'TroubleTicketAttributeValueChangeEvent',
    'TroubleTicketAttributeValueChangeEvent',
    'TroubleTicketDeleteEvent',
  ]);
  assert.equal(rx.got[0].path, '/tmf/listener/troubleTicketCreateEvent');
  const first = rx.got[0].body;
  assert.equal(first['@type'], 'TroubleTicketCreateEvent');
  assert.equal(typeof first.eventId, 'string');
  assert.equal(typeof first.eventTime, 'string');
  assert.equal(first.event.troubleTicket.id, id);
  assert.equal(first.event.troubleTicket['@type'], 'TroubleTicket');
  assert.equal(rx.got[3].body.event.troubleTicket.id, 'CS0000002');
  assert.equal(rx.got[3].body.event.troubleTicket.note.at(-1).text, 'Engineer on the way');
  const deleted = rx.got[4].body.event.troubleTicket;
  assert.equal(deleted.id, id);
  assert.equal(deleted.name, 'Line down in Zwolle');

  assert.equal((await call(`${HUB}/${sub.id}`, { user: 'u-fatima', method: 'DELETE' })).status, 404);
  assert.equal((await call(`${HUB}/${sub.id}`, { user: 'u-sam', method: 'DELETE' })).status, 204);
  await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'After unsubscribing' } });
  assert.equal((await hub.flush()).delivered, 0);
  assert.equal(rx.got.length, 5);
});

test('A subscriber gets only tickets they may read, with only the fields they may see', async (t) => {
  const { call, rx, hub, subscribe } = await setup(t);
  await subscribe('u-eva');
  await subscribe('u-audit');
  await call(`${TT}/CS0000001`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'Pieter’s ticket' } });
  await call(`${TT}/CS0000003`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'Eva’s ticket' } });
  const result = await hub.flush();
  const toEva = rx.got.filter((g) => g.body.event.troubleTicket.relatedParty);
  assert.deepEqual(toEva.map((g) => g.body.event.troubleTicket.id), ['CS0000003'], 'Eva only hears about her own ticket');
  assert.ok(!toEva[0].body.event.troubleTicket.note.some((n: any) => /roostersysteem/i.test(n.text)), 'no internal notes');
  const toAuditor = rx.got.filter((g) => !g.body.event.troubleTicket.relatedParty);
  assert.equal(toAuditor.length, 2);
  for (const g of toAuditor) {
    const keys = Object.keys(g.body.event.troubleTicket);
    for (const hidden of ['description', 'priority', 'channel', 'creationDate']) assert.ok(!keys.includes(hidden), `'${hidden}' is hidden`);
  }
  assert.equal(result.skipped, 1, 'the notification about Pieter’s ticket is not sent to Eva');
});

test('A change the subscriber may not see sends nothing, even if they may read the ticket', async (t) => {
  const { p, call, rx, hub, subscribe } = await setup(t);
  await subscribe('u-eva');
  await subscribe('u-audit');
  const caseId = String((await p.store.get(`SELECT "id" FROM "case" WHERE "number" = ?`, ['CS0000003']))!.id);
  const audience = () => rx.got.map((g) => (g.body.event.troubleTicket.relatedParty ? 'eva' : 'auditor')).sort();

  // The description is hidden from the auditor: only Eva hears about it.
  await call(`${TT}/CS0000003`, { user: 'u-sam', method: 'PATCH', type: merge, body: { description: 'Updated description' } });
  await hub.flush();
  assert.deepEqual(audience(), ['eva']);

  // An internal work note is hidden from the customer, and notes are hidden from the auditor: nobody hears about it.
  rx.got.length = 0;
  const note = await call('/api/t/case_note', { user: 'u-sam', method: 'POST', body: { case: caseId, kind: 'work_note', body: 'Internal only' } });
  assert.equal(note.status, 201, JSON.stringify(note.json));
  const internal = await hub.flush();
  assert.equal(internal.delivered, 0);
  assert.equal(internal.skipped, 2);

  // A comment is visible to Eva.
  await call(`${TT}/CS0000003`, { user: 'u-sam', method: 'PATCH', type: merge, body: { note: [{ text: 'We are on it' }] } });
  await hub.flush();
  assert.deepEqual(audience(), ['eva']);

  // A status change is visible to both.
  rx.got.length = 0;
  await call(`${TT}/CS0000003`, { user: 'u-sam', method: 'PATCH', type: merge, body: { status: 'pending' } });
  await hub.flush();
  assert.deepEqual(audience(), ['auditor', 'eva']);
});

test('An update whose change cannot be established is not announced', async (t) => {
  const { p, rx, hub, subscribe } = await setup(t);
  const sub = await subscribe('u-sam');
  const caseId = String((await p.store.get(`SELECT "id" FROM "case" WHERE "number" = ?`, ['CS0000002']))!.id);
  const stamp = p.now().toISOString();
  const rows: [string, string | null][] = [
    ['TroubleTicketAttributeValueChangeEvent', null],
    ['TroubleTicketStatusChangeEvent', null],
    ['TroubleTicketAttributeValueChangeEvent', 'not json'],
    ['TroubleTicketAttributeValueChangeEvent', '[]'],
    ['TroubleTicketAttributeValueChangeEvent', '{"subject":true}'],
  ];
  for (const [i, [type, changed]] of rows.entries()) {
    await p.store.run(
      `INSERT INTO "tmf_hub_delivery" ("id", "seq", "subscription", "event_type", "record_id", "changed", "status", "attempts", "next_attempt_at", "created_at", "updated_at", "created_by", "updated_by")
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, 'system', 'system')`,
      [`incomplete-${i}`, 1000 + i, sub.id, type, caseId, changed, stamp, stamp, stamp],
    );
  }
  const result = await hub.flush();
  assert.equal(result.delivered, 0);
  assert.equal(result.skipped, rows.length);
  assert.equal(rx.got.length, 0);
});

test('Subscriptions stay out of the shared CloudEvents stream', async (t) => {
  setHubSecurity(open);
  t.after(() => setHubSecurity(null));
  const { p, call } = await start(t, { events: true });
  const rx = await receiver(t);
  const sub = await call(HUB, { user: 'u-sam', method: 'POST', body: { callback: rx.url } });
  assert.equal(sub.status, 201);
  await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'Still announced' } });
  assert.equal((await new HubDispatcher(p).flush()).delivered, 1);
  await call(`${HUB}/${sub.json.id}`, { user: 'u-sam', method: 'DELETE' });
  const events = await p.store.all(`SELECT "type", "payload" FROM "_outbox" ORDER BY "seq"`);
  assert.ok(events.some((e) => String(e.type).endsWith('.case.updated')), 'normal record events are still emitted');
  for (const e of events) {
    assert.ok(!String(e.type).includes('tmf_hub'), `no event for ${String(e.type)}`);
    assert.ok(!String(e.payload).includes(rx.url), 'the callback never appears in an event');
  }
});

test('A subscription can filter on event type', async (t) => {
  const { call, rx, hub, subscribe } = await setup(t);
  await subscribe('u-sam', 'eventType=TroubleTicketStatusChangeEvent');
  await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'Renamed' } });
  await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { status: 'inProgress' } });
  await hub.flush();
  assert.deepEqual(types(rx.got), ['TroubleTicketStatusChangeEvent']);
  assert.equal((await call(HUB, { user: 'u-sam', method: 'POST', body: { callback: rx.url, query: 'status=resolved' } })).status, 400);
  assert.equal((await call(HUB, { user: 'u-sam', method: 'POST', body: { callback: rx.url, query: 'eventType=Unknown' } })).status, 400);
});

test('A ticket deleted before delivery is not announced from memory', async (t) => {
  const { call, rx, hub, subscribe } = await setup(t);
  await subscribe('u-sam');
  const created = await call(TT, {
    user: 'u-sam',
    method: 'POST',
    body: { description: 'Short-lived', severity: 'Minor', ticketType: 'question', relatedParty: [{ role: 'customer', partyOrPartyRole: { id: 'a-zorg' } }] },
  });
  await call(`${TT}/${created.json.id}`, { user: 'u-sam', method: 'DELETE' });
  const result = await hub.flush();
  assert.deepEqual(types(rx.got), ['TroubleTicketDeleteEvent'], 'the create event is skipped: access can no longer be checked on the live record');
  assert.equal(result.skipped, 1);
});

test('Failed deliveries are retried with backoff, in order', async (t) => {
  const { call, rx, hub, subscribe, advance } = await setup(t);
  await subscribe('u-sam');
  rx.state.fail = 1;
  await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'First' } });
  await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'Second' } });
  const first = await hub.flush();
  assert.deepEqual([first.delivered, first.failed], [0, 1]);
  assert.equal((await hub.flush()).delivered, 0, 'waits for the backoff, and the second waits for the first');
  advance(1);
  const second = await hub.flush();
  assert.equal(second.delivered, 2);
  assert.deepEqual(
    rx.got.map((g) => g.body.event.troubleTicket.name),
    ['Second', 'Second'],
    'each notification carries the ticket as it is at delivery',
  );
});

test('A subscription waiting for a retry does not hold up other subscriptions', async (t) => {
  const { p, call, rx, subscribe } = await setup(t);
  const other = await receiver(t);
  await subscribe('u-sam');
  const res = await call(HUB, { user: 'u-fatima', method: 'POST', body: { callback: other.url } });
  assert.equal(res.status, 201);
  const hub = new HubDispatcher(p, { batchSize: 2 });
  rx.state.fail = 100;
  for (const name of ['One', 'Two', 'Three']) {
    await call(`${TT}/CS0000002`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name } });
  }
  const first = await hub.flush();
  assert.deepEqual([first.delivered, first.failed], [1, 1]);
  // The failing subscription's backlog would fill a batch of 2; it is left out while it waits.
  assert.equal((await hub.flush()).delivered, 2);
  assert.equal(other.got.length, 3);
  assert.equal(rx.got.length, 0);
});

test('Callbacks must be https and may not point to private or loopback addresses', async (t) => {
  const { call } = await start(t);
  setHubSecurity({ allowHttp: false, allowPrivate: false });
  t.after(() => setHubSecurity(null));
  for (const callback of [
    'http://example.com/listener',
    'https://127.0.0.1/listener',
    'https://10.1.2.3/listener',
    'https://192.168.1.10/listener',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/listener',
    'https://[::ffff:10.0.0.1]/listener',
    'https://localhost/listener',
    'https://user:secret@example.com/listener',
    'not a url',
  ]) {
    const res = await call(HUB, { user: 'u-sam', method: 'POST', body: { callback } });
    assert.equal(res.status, 400, callback);
    assert.equal(res.json['@type'], 'Error');
  }
  const rest = await call('/api/t/tmf_hub', { user: 'u-sam', method: 'POST', body: { api: 'troubleTicket', callback: 'https://10.0.0.1/x' } });
  assert.equal(rest.status, 400, 'the REST API applies the same check');
  assert.equal((await call(HUB, { user: 'u-sam', method: 'POST', body: {} })).status, 400, 'callback is required');

  assert.equal(isBlockedAddress('8.8.8.8'), false);
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('10.0.0.1'), false);

  assert.equal(isBlockedAddress('2001:4860:4860::8888'), false);
  assert.equal(isBlockedAddress('172.20.0.1'), true);
  assert.equal(isBlockedAddress('fd00::1'), true);
});

test('Development mode allows http only to this machine', async () => {
  const dev = { allowHttp: true, allowPrivate: false };
  assert.equal(await checkCallback('http://127.0.0.1:8080/listener', dev), 'http://127.0.0.1:8080/listener');
  assert.equal(await checkCallback('http://[::1]:8080/listener', dev), 'http://[::1]:8080/listener');
  for (const callback of ['http://8.8.8.8/listener', 'http://10.0.0.1/listener', 'http://[2001:4860:4860::8888]/listener']) {
    await assert.rejects(checkCallback(callback, dev), /https/, callback);
    // Allowing private addresses does not widen http either.
    await assert.rejects(checkCallback(callback, { allowHttp: true, allowPrivate: true }), /https/, callback);
  }
  // Outside development mode, http is refused even to this machine.
  await assert.rejects(checkCallback('http://127.0.0.1:8080/listener', { allowHttp: false, allowPrivate: true }), /https/);
  // https to this machine still needs allowPrivate, also in development mode.
  await assert.rejects(checkCallback('https://127.0.0.1/listener', dev), /private/);
});
