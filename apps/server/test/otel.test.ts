// SPDX-License-Identifier: AGPL-3.0-or-later
// End-to-end: Servry met OpenTelemetry tegen een lokale OTLP-ontvanger (in plaats van een Collector).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttp, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { EventDispatcher, createServer, httpSink, log, parseTraceparent, setupTelemetry, tracer } from '@servry/core';
import type { CloudEvent } from '@servry/core';
import { createPlatform } from '../src/app.ts';
import { decode, hex, int, str, sub, subs, type Raw } from '../../../packages/core/test/helpers/protobuf.ts';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const TID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SID = '00f067aa0ba902b7';

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

async function listen(t: { after: (fn: () => void) => void }, server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Neemt alles aan wat binnenkomt: OTLP-exports en CloudEvents. */
async function receiver(t: { after: (fn: () => void) => void }) {
  const got: Received[] = [];
  const server = createHttp(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    got.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  return { base: await listen(t, server), got };
}

async function until<T>(fn: () => Promise<T | undefined>, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('Niet op tijd ontvangen');
    await new Promise((r) => setTimeout(r, 10));
  }
}

type JsonSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  attributes: Array<{ key: string; value: Record<string, unknown> }>;
  links: Array<{ traceId: string; spanId: string }>;
};
const attr = (s: JsonSpan, key: string) => s.attributes.find((a) => a.key === key)?.value;

test('Eén trace van verzoek via CloudEvent tot aflevering (OTLP/JSON)', async (t) => {
  const otlp = await receiver(t);
  const telemetry = setupTelemetry({
    env: {
      OTEL_EXPORTER_OTLP_ENDPOINT: otlp.base,
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      OTEL_BSP_SCHEDULE_DELAY: '10',
      OTEL_METRICS_EXPORTER: 'none',
      OTEL_LOGS_EXPORTER: 'none',
      OTEL_SERVICE_NAME: 'servry-test',
    },
    serviceVersion: '9.9.9',
    write: () => undefined,
  });
  const p = await createPlatform({ ...(await testDb()), events: { enabled: true, source: 'urn:servry:test' } });
  await p.seed();
  telemetry.attachMetrics(p.metrics);
  const base = await listen(t, createServer(p, { dev: true }));

  const res = await fetch(`${base}/api/t/case`, {
    method: 'POST',
    headers: { 'x-servry-user': 'u-fatima', 'content-type': 'application/json', traceparent: `00-${TID}-${SID}-01` },
    body: JSON.stringify({ subject: 'Via een trace', account: 'a-zorg', contact: 'c-eva' }),
  });
  assert.equal(res.status, 201);

  const exported = async (): Promise<JsonSpan[]> => {
    await telemetry.forceFlush();
    return otlp.got
      .filter((r) => r.path === '/v1/traces')
      .flatMap((r) => JSON.parse(r.body.toString()).resourceSpans.flatMap((rs: any) => rs.scopeSpans.flatMap((ss: any) => ss.spans)));
  };

  // 1. De SERVER-span zet de trace van de aanroeper voort.
  const server = await until(async () => (await exported()).find((s) => s.name === 'POST /api/t/:table'));
  assert.equal(server.traceId, TID);
  assert.equal(server.parentSpanId, SID);
  assert.equal(server.kind, 2);
  assert.deepEqual(attr(server, 'http.route'), { stringValue: '/api/t/:table' });
  assert.deepEqual(attr(server, 'http.response.status_code'), { intValue: '201' });
  assert.deepEqual(attr(server, 'http.request.method'), { stringValue: 'POST' });
  const first = otlp.got.find((r) => r.path === '/v1/traces')!;
  assert.equal(first.headers['content-type'], 'application/json');
  const resource = JSON.parse(first.body.toString()).resourceSpans[0].resource.attributes;
  assert.deepEqual(resource.find((a: any) => a.key === 'service.name').value, { stringValue: 'servry-test' });
  assert.deepEqual(resource.find((a: any) => a.key === 'service.version').value, { stringValue: '9.9.9' });

  // 2. Het CloudEvent draagt de tracingextensie met de context van die span.
  const payloads = (await p.store.all(`SELECT "payload" FROM "_outbox" ORDER BY "seq"`)).map((r) => JSON.parse(String(r.payload)) as CloudEvent);
  const created = payloads.find((e) => e.type === 'io.servry.case.created')!;
  assert.equal(created.traceparent, `00-${TID}-${server.spanId}-01`);

  // 3. Afleveren: een PRODUCER-span met links naar de veroorzakende trace; de afnemer krijgt een traceparent-header.
  const d = new EventDispatcher(p, httpSink(`${otlp.base}/sink`));
  const flushed = await d.flush();
  assert.equal(flushed.delivered, payloads.length);
  const deliveries = otlp.got.filter((r) => r.path === '/sink');
  assert.equal((JSON.parse(deliveries[0].body.toString()) as CloudEvent).traceparent, created.traceparent);

  const spans = await until(async () => {
    const all = await exported();
    return all.some((s) => s.kind === 4) && all.filter((s) => s.kind === 3).length >= deliveries.length ? all : undefined;
  });
  const producer = spans.find((s) => s.kind === 4)!;
  assert.match(producer.name, /^send 127\.0\.0\.1:\d+$/);
  assert.equal(producer.parentSpanId, undefined, 'aflevering begint een eigen trace');
  assert.ok(producer.links.some((l) => l.traceId === TID && l.spanId === server.spanId));
  assert.deepEqual(attr(producer, 'messaging.operation.type'), { stringValue: 'send' });
  const clients = spans.filter((s) => s.kind === 3 && s.parentSpanId === producer.spanId);
  assert.equal(clients.length, deliveries.length);
  for (const r of deliveries) {
    const ctx = parseTraceparent(String(r.headers.traceparent))!;
    assert.equal(ctx.traceId, producer.traceId);
    assert.ok(clients.some((c) => c.spanId === ctx.spanId));
  }
  assert.deepEqual(attr(clients[0], 'http.response.status_code'), { intValue: '200' });

  // Eigen metrics op /metrics.
  assert.match((await p.metrics.render()), /servry_otel_exported_total\{signal="traces"\} [1-9]/);
  await telemetry.shutdown();
});

test('OTLP/protobuf met gzip: traces, logs en metrics zijn correct te decoderen', async (t) => {
  const otlp = await receiver(t);
  const telemetry = setupTelemetry({
    env: {
      OTEL_EXPORTER_OTLP_ENDPOINT: otlp.base,
      OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip',
      OTEL_BSP_SCHEDULE_DELAY: '10',
      OTEL_BLRP_SCHEDULE_DELAY: '10',
      OTEL_METRIC_EXPORT_INTERVAL: '3600000',
    },
    write: () => undefined,
  });
  const p = await createPlatform(await testDb());
  await p.seed();
  telemetry.attachMetrics(p.metrics);
  const base = await listen(t, createServer(p, { dev: true }));
  const res = await fetch(`${base}/api/t/case`, { headers: { 'x-servry-user': 'u-fatima', traceparent: `00-${TID}-${SID}-01` } });
  assert.equal(res.status, 200);
  await tracer.inSpan('handmatig', { parent: parseTraceparent(`00-${TID}-${SID}-01`)! }, () => log.warn('Testmelding', { 'servry.test': true }));

  const bodies = async (path: string): Promise<Raw[]> => {
    await telemetry.forceFlush();
    return otlp.got
      .filter((r) => r.path === path)
      .map((r) => {
        assert.equal(r.headers['content-type'], 'application/x-protobuf');
        assert.equal(r.headers['content-encoding'], 'gzip');
        return decode(gunzipSync(r.body));
      });
  };

  // Traces: ExportTraceServiceRequest → ResourceSpans(1) → ScopeSpans(2) → Span(2).
  const span = await until(async () =>
    (await bodies('/v1/traces'))
      .flatMap((req) => subs(req, 1).flatMap((rs) => subs(rs, 2).flatMap((ss) => subs(ss, 2))))
      .find((s) => str(s, 5) === 'GET /api/t/:table'),
  );
  assert.equal(hex(span, 1), TID);
  assert.equal(hex(span, 4), SID);
  assert.equal(int(span, 6), 2n);
  assert.ok(int(span, 8)! >= int(span, 7)!);

  // Logs: ExportLogsServiceRequest → ResourceLogs(1) → ScopeLogs(2) → LogRecord(2).
  const record = await until(async () =>
    (await bodies('/v1/logs'))
      .flatMap((req) => subs(req, 1).flatMap((rl) => subs(rl, 2).flatMap((sl) => subs(sl, 2))))
      .find((r) => str(sub(r, 5), 1) === 'Testmelding'),
  );
  assert.equal(int(record, 2), 13n); // WARN
  assert.equal(str(record, 3), 'WARN');
  assert.equal(hex(record, 9), TID);
  assert.equal((record.get(10)![0] as Buffer).length, 8);

  // Metrics: ExportMetricsServiceRequest → ResourceMetrics(1) → ScopeMetrics(2) → Metric(2).
  const metric = await until(async () =>
    (await bodies('/v1/metrics'))
      .flatMap((req) => subs(req, 1).flatMap((rm) => subs(rm, 2).flatMap((sm) => subs(sm, 2))))
      .find((m) => str(m, 1) === 'servry_http_requests'),
  );
  const sum = sub(metric, 7);
  assert.equal(int(sum, 2), 2n); // cumulatief
  assert.equal(int(sum, 3), 1n); // monotoon
  const dp = sub(sum, 1);
  const value = Buffer.alloc(8);
  value.writeBigUInt64LE(int(dp, 4)!);
  assert.equal(value.readDoubleLE(), 1);
  await telemetry.shutdown();
});
