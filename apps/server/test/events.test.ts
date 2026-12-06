// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttp, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EventDispatcher,
  SYSTEM_SUBJECT,
  backoffMs,
  httpSink,
  kafkaBridgeSink,
  readCloudEvent,
  sinkFromEnv,
} from '@servry/core';
import type { CloudEvent, EventSink, Platform, SendResult } from '@servry/core';
import { createPlatform } from '../src/app.ts';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const START = new Date('2026-11-30T10:00:00Z').getTime();

async function setup() {
  let now = START;
  const p = await createPlatform({ ...(await testDb()), clock: () => new Date(now), events: { enabled: true, source: 'urn:servry:test' } });
  await p.seed();
  return { p, advance: (ms: number) => (now += ms) };
}

async function outbox(p: Platform): Promise<Array<{ type: string; status: string; attempts: number; event: CloudEvent }>> {
  return (await p.store.all(`SELECT "type", "status", "attempts", "payload" FROM "_outbox" ORDER BY "seq"`))
    .map((r) => ({ type: String(r.type), status: String(r.status), attempts: Number(r.attempts), event: JSON.parse(String(r.payload)) }));
}

/** In-memory receiver that you can make fail. */
function memorySink(plan: (events: CloudEvent[]) => SendResult = (e) => ({ delivered: e.length })) {
  const received: CloudEvent[] = [];
  let calls = 0;
  const sink: EventSink & { received: CloudEvent[]; calls: () => number; plan: typeof plan } = {
    kind: 'test',
    target: 'memory',
    received,
    calls: () => calls,
    plan,
    async send(events) {
      calls++;
      const r = sink.plan(events);
      received.push(...events.slice(0, r.delivered));
      return r;
    },
  };
  return sink;
}

async function listen(t: { after: (fn: () => void) => void }, server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function readAll(req: IncomingMessage): Promise<string> {
  return new Promise((ok) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => ok(body));
  });
}

test('Changes arrive in the outbox as CloudEvents, in the same transaction, without secret fields', async () => {
  const { p } = await setup();
  assert.equal((await p.events.stats()).pending, 0, 'sample data creates no events');

  const fatima = (await p.subjectFor('u-fatima'))!;
  const created = await p.records.create(fatima, 'case', { subject: 'Printer broken', account: 'a-zorg', contact: 'c-eva' });
  let events = (await outbox(p));
  assert.equal(events.length, 1);
  const e = events[0].event;
  assert.equal(e.specversion, '1.0');
  assert.equal(e.type, 'io.servry.case.created');
  assert.equal(e.source, 'urn:servry:test');
  assert.equal(e.subject, `case/${created.id}`);
  assert.equal(e.datacontenttype, 'application/json');
  assert.equal(e.time, '2026-11-30T10:00:00.000Z');
  assert.match(e.id, /^[0-9a-f-]{36}$/);
  const data = e.data as { actor: string; record: Record<string, unknown> };
  assert.equal(data.actor, 'u-fatima');
  assert.equal(data.record.number, created.number);
  assert.equal(data.record.sla_policy, 'sla-goud', 'fields that hooks fill in are included too');

  await p.records.update(fatima, 'case', String(created.id), { status: 'in_progress' });
  events = (await outbox(p));
  // The requester (Eva) is notified of the status change (T20); notifications are records and emit events too.
  assert.deepEqual(events.map((x) => x.type), ['io.servry.case.created', 'io.servry.case.updated', 'io.servry.notification.created', 'io.servry.case.status_changed']);
  const changes = (events[1].event.data as { changes: Record<string, { from: unknown; to: unknown }> }).changes;
  assert.deepEqual(changes.status, { from: 'new', to: 'in_progress' });
  assert.deepEqual((events[3].event.data as { from: string; to: string }).to, 'in_progress');

  // A failed change (resolving without a resolution) leaves no event behind.
  await assert.rejects(async () => await p.records.update(fatima, 'case', String(created.id), { status: 'resolved' }), /Fill in the resolution notes first/);
  assert.equal((await outbox(p)).length, 4);

  // Secret fields (token hashes) are never included.
  await p.records.create(SYSTEM_SUBJECT, 'user', { name: 'New colleague', email: 'new@example.test', kind: 'staff', roles: ['agent'], active: true });
  const userEvent = (await outbox(p)).at(-1)!.event;
  assert.equal(userEvent.type, 'io.servry.user.created');
  assert.ok(!('api_token_hash' in (userEvent.data as { record: object }).record));

  // Without 'enabled' nothing is recorded.
  const off = await createPlatform({ ...(await testDb()), clock: () => new Date(START) });
  await off.seed();
  await off.records.create((await off.subjectFor('u-fatima'))!, 'case', { subject: 'No events', account: 'a-zorg', contact: 'c-eva' });
  assert.equal((await off.events.stats()).pending, 0);
});

test('Dispatcher: in order, retry with backoff, partly delivered, and giving up after too many attempts', async () => {
  const { p, advance } = await setup();
  const fatima = (await p.subjectFor('u-fatima'))!;
  for (const subject of ['One', 'Two', 'Three']) await p.records.create(fatima, 'case', { subject, account: 'a-zorg', contact: 'c-eva' });

  const sink = memorySink(() => ({ delivered: 0, error: 'HTTP 503' }));
  const d = new EventDispatcher(p, sink, { maxAttempts: 3 });
  assert.deepEqual(await d.flush(), { delivered: 0, failed: 1, dead: 0 });
  assert.equal((await outbox(p))[0].attempts, 1);
  assert.equal((await p.store.get(`SELECT "last_error" FROM "_outbox" ORDER BY "seq" LIMIT 1`))!.last_error, 'HTTP 503');

  // Not due yet: the receiver is not called again.
  await d.flush();
  assert.equal(sink.calls(), 1);

  // After the wait: first only one delivered, then the rest.
  advance(backoffMs(1));
  sink.plan = () => ({ delivered: 1, error: 'Kafka error' });
  assert.deepEqual(await d.flush(), { delivered: 1, failed: 1, dead: 0 });
  advance(backoffMs(1));
  sink.plan = (e) => ({ delivered: e.length });
  assert.deepEqual(await d.flush(), { delivered: 2, failed: 0, dead: 0 });
  assert.deepEqual(
    sink.received.map((e) => (e.data as { record: { subject: string } }).record.subject),
    ['One', 'Two', 'Three'],
    'delivered in order',
  );
  assert.equal((await p.events.stats()).pending, 0);

  // An event that keeps failing is given up after maxAttempts; the next one simply continues.
  await p.records.create(fatima, 'case', { subject: 'Gifpil', account: 'a-zorg', contact: 'c-eva' });
  await p.records.create(fatima, 'case', { subject: 'Afterwards', account: 'a-zorg', contact: 'c-eva' });
  sink.plan = (e) => ((e[0].data as { record: { subject: string } }).record.subject === 'Gifpil' ? { delivered: 0, error: 'Ongeldig' } : { delivered: e.length });
  await d.flush();
  advance(backoffMs(1));
  await d.flush();
  advance(backoffMs(2));
  assert.deepEqual(await d.flush(), { delivered: 1, failed: 0, dead: 1 });
  assert.equal((await p.events.stats()).dead, 1);
  assert.equal(sink.received.at(-1) && (sink.received.at(-1)!.data as { record: { subject: string } }).record.subject, 'Afterwards');

  const text = (await p.metrics.render());
  assert.match(text, /^servry_events_delivered_total\{sink="test"\} 4$/m);
  assert.match(text, /^servry_events_dead_total\{sink="test"\} 1$/m);
  assert.match(text, /^servry_outbox_events\{status="dead"\} 1$/m);
  assert.match(text, /^servry_outbox_oldest_pending_age_seconds 0$/m);
});

test('The wait doubles per attempt up to at most five minutes', () => {
  assert.deepEqual([1, 2, 3, 4].map(backoffMs), [1000, 2000, 4000, 8000]);
  assert.equal(backoffMs(30), 300_000);
});

test('HTTP receiver: CloudEvents in structured mode, with a token, and stops at the first error', async (t) => {
  const seen: Array<{ type: string; auth: string; body: CloudEvent }> = [];
  const url = await listen(
    t,
    createHttp(async (req, res) => {
      const body = JSON.parse(await readAll(req)) as CloudEvent;
      seen.push({ type: String(req.headers['content-type']), auth: String(req.headers.authorization), body });
      res.writeHead(seen.length === 2 ? 500 : 202).end();
    }),
  );
  const event = (n: number): CloudEvent => ({ specversion: '1.0', id: `e${n}`, source: 'urn:servry:test', type: 'io.servry.case.created', data: { n } });
  const sink = httpSink(`${url}/broker`, { token: 'secret' });
  assert.deepEqual(await sink.send([event(1), event(2), event(3)]), { delivered: 1, error: 'HTTP 500' });
  assert.equal(seen.length, 2, 'send nothing more after the error');
  assert.equal(seen[0].type, 'application/cloudevents+json; charset=utf-8');
  assert.equal(seen[0].auth, 'Bearer secret');
  assert.deepEqual(seen[0].body, event(1));
  assert.throws(() => httpSink('ftp://elders'), /http or https URL/);
});

test('Strimzi Kafka Bridge receiver: key per record, CloudEvents header, error codes per message', async (t) => {
  let request: { path: string; type: string; body: { records: Array<{ key: string; value: CloudEvent; headers: Array<{ key: string; value: string }> }> } } | null = null;
  const url = await listen(
    t,
    createHttp(async (req, res) => {
      request = { path: String(req.url), type: String(req.headers['content-type']), body: JSON.parse(await readAll(req)) };
      res.writeHead(200, { 'content-type': 'application/vnd.kafka.v2+json' });
      res.end(JSON.stringify({ offsets: [{ partition: 0, offset: 41 }, { error_code: 40401, message: 'Topic does not exist' }] }));
    }),
  );
  const events: CloudEvent[] = [
    { specversion: '1.0', id: 'a', source: 's', type: 'io.servry.case.created', subject: 'case/1' },
    { specversion: '1.0', id: 'b', source: 's', type: 'io.servry.case.updated', subject: 'case/1' },
  ];
  const sink = kafkaBridgeSink(`${url}/`, 'servry.events');
  assert.deepEqual(await sink.send(events), { delivered: 1, error: 'Kafka error 40401: Topic does not exist' });
  assert.equal(request!.path, '/topics/servry.events');
  assert.equal(request!.type, 'application/vnd.kafka.json.v2+json');
  const record = request!.body.records[0];
  assert.equal(record.key, 'case/1', 'same record → same partition → in order');
  assert.deepEqual(record.value, events[0]);
  assert.equal(Buffer.from(record.headers[0].value, 'base64').toString(), 'application/cloudevents+json; charset=UTF-8');
  assert.throws(() => kafkaBridgeSink(url, 'ongeldig topic!'), /Invalid Kafka topic name/);
});

test('Receiver from environment variables', () => {
  assert.equal(sinkFromEnv({}), null);
  assert.equal(sinkFromEnv({ SERVRY_EVENTS_SINK: 'http://broker-ingress.knative-eventing.svc.cluster.local/ns/default' })!.kind, 'http');
  const kafka = sinkFromEnv({ SERVRY_EVENTS_SINK: 'http://bridge:8080', SERVRY_EVENTS_KIND: 'kafka-bridge' })!;
  assert.equal(kafka.target, 'http://bridge:8080/topics/servry.events');
  assert.throws(() => sinkFromEnv({ SERVRY_EVENTS_SINK: 'http://x', SERVRY_EVENTS_KIND: 'nats' }), /choose http or kafka-bridge/);
});

test('Receiving: structured and binary mode of CloudEvents, plain JSON stays plain JSON', () => {
  const req = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;
  const structured = readCloudEvent(req({ 'content-type': 'application/cloudevents+json' }), {
    specversion: '1.0',
    id: '1',
    source: 'crm',
    type: 'com.example.crm.sync',
    data: { accounts: [] },
  });
  assert.equal(structured.event?.type, 'com.example.crm.sync');
  assert.deepEqual(structured.data, { accounts: [] });

  const binary = readCloudEvent(req({ 'ce-specversion': '1.0', 'ce-id': '2', 'ce-type': 'com.example.crm.sync', 'ce-source': 'crm' }), { accounts: [] });
  assert.equal(binary.event?.source, 'crm');
  assert.deepEqual(binary.data, { accounts: [] });

  assert.deepEqual(readCloudEvent(req({ 'content-type': 'application/json' }), { accounts: [] }), { event: null, data: { accounts: [] } });
  assert.throws(() => readCloudEvent(req({ 'content-type': 'application/cloudevents+json' }), { data: {} }), /Invalid CloudEvent/);
  assert.throws(() => readCloudEvent(req({ 'ce-specversion': '0.3', 'ce-id': '3', 'ce-type': 'x' }), {}), /Invalid CloudEvent/);
  assert.throws(() => readCloudEvent(req({ 'content-type': 'application/cloudevents-batch+json' }), []), /batched mode/);
});
