// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BatchQueue,
  MetricsRegistry,
  OTLP_SCHEMAS,
  OtlpExporter,
  Tracer,
  buildResource,
  encodeMessage,
  formatTraceparent,
  log,
  metricsRequest,
  parentBased,
  parseKeyValueList,
  parseTraceparent,
  samplerFromName,
  setupTelemetry,
  signalConfig,
  traceIdRatio,
  tracer,
  tracesRequest,
  alwaysOn,
  alwaysOff,
} from '@servry/core';
import type { LogLevel, Span, SpanProcessor } from '@servry/core';
import { decode, hex, int, str, sub, subs } from './helpers/protobuf.ts';

const TID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SID = '00f067aa0ba902b7';

/** Span-processor in het geheugen. */
function memoryProcessor(): SpanProcessor & { spans: Span[] } {
  const spans: Span[] = [];
  return { spans, onEnd: (s) => void spans.push(s), forceFlush: async () => undefined, shutdown: async () => undefined };
}

test('W3C traceparent: geldige en ongeldige headers', async () => {
  const ctx = parseTraceparent(`00-${TID}-${SID}-01`, 'servry=1');
  assert.deepEqual(ctx, { traceId: TID, spanId: SID, sampled: true, remote: true, traceState: 'servry=1' });
  assert.equal(parseTraceparent(`00-${TID}-${SID}-00`)?.sampled, false);
  assert.equal(formatTraceparent(ctx), `00-${TID}-${SID}-01`);

  for (const bad of [
    `00-${TID.toUpperCase()}-${SID}-01`, // hoofdletters
    `00-${'0'.repeat(32)}-${SID}-01`, // trace-id alleen nullen
    `00-${TID}-${'0'.repeat(16)}-01`, // span-id alleen nullen
    `ff-${TID}-${SID}-01`, // versie ff
    `00-${TID}-${SID}-01-extra`, // versie 00 met extra veld
    `00-${TID}-${SID}-1`, // te kort
    'onzin',
  ]) {
    assert.equal(parseTraceparent(bad), null, bad);
  }
  // Een latere versie mag extra velden hebben.
  assert.equal(parseTraceparent(`cc-${TID}-${SID}-01-wat-nieuws`)?.traceId, TID);
  assert.equal(formatTraceparent({ traceId: '', spanId: '', sampled: true }), null);
});

test('Samplers: vaste verhouding is deterministisch, parentbased volgt de ouder', async () => {
  const low = `${'a'.repeat(18)}${'0'.repeat(14)}`;
  const high = `${'a'.repeat(18)}${'f'.repeat(14)}`;
  const half = traceIdRatio(0.5);
  assert.equal(half(low, undefined), true);
  assert.equal(half(high, undefined), false);
  assert.equal(half(low, undefined), half(low, undefined));
  assert.equal(traceIdRatio(0)(low, undefined), false);
  assert.equal(traceIdRatio(1)(high, undefined), true);

  const pb = parentBased(alwaysOff);
  assert.equal(pb(TID, { traceId: TID, spanId: SID, sampled: true }), true);
  assert.equal(pb(TID, { traceId: TID, spanId: SID, sampled: false }), false);
  assert.equal(pb(TID, undefined), false);
  assert.equal(samplerFromName('always_on', undefined), alwaysOn);
  assert.equal(samplerFromName('parentbased_traceidratio', '0')!(TID, undefined), false);
  assert.equal(samplerFromName('b3', undefined), null);
});

test('Tracer zonder exporter geeft alleen de context van de aanroeper door', async () => {
  const t = new Tracer();
  const root = t.startSpan('los');
  assert.equal(root.recording, false);
  assert.equal(formatTraceparent(root.context), null);

  const parent = parseTraceparent(`00-${TID}-${SID}-01`)!;
  const span = t.startSpan('verzoek', { kind: 'server', parent });
  assert.equal(span.recording, false);
  t.withSpan(span, () => assert.equal(t.current()?.traceparent, `00-${TID}-${SID}-01`));
  assert.equal(t.current(), null, 'buiten de span geen context');
});

test('Tracer met exporter: ouder en kind, fouten, sampling en headers', async () => {
  const t = new Tracer();
  const mem = memoryProcessor();
  t.configure({ processors: [mem] });

  const parent = parseTraceparent(`00-${TID}-${SID}-01`)!;
  const server = t.startSpan('GET', { kind: 'server', parent });
  await t.withSpan(server, async () => {
    await t.inSpan('stap', {}, async (child) => {
      child.setAttribute('a', 1);
      assert.deepEqual(t.inject({}), { traceparent: `00-${TID}-${child.context.spanId}-01` });
    });
    await assert.rejects(t.inSpan('mislukt', {}, () => Promise.reject(new TypeError('kapot'))), /kapot/);
  });
  server.end();

  assert.deepEqual(mem.spans.map((s) => s.name), ['stap', 'mislukt', 'GET']);
  const [step, failed, srv] = mem.spans;
  assert.equal(srv.parentSpanId, SID);
  assert.equal(srv.context.traceId, TID);
  assert.equal(step.parentSpanId, srv.context.spanId);
  assert.equal(failed.status.code, 'error');
  assert.equal(failed.events[0].name, 'exception');
  assert.equal(failed.events[0].attributes['exception.type'], 'TypeError');

  // Niet gesampled: niets exporteren, wel doorgeven met vlag 00.
  t.configure({ sampler: parentBased(alwaysOff) });
  const quiet = t.startSpan('stil');
  assert.equal(quiet.recording, false);
  assert.match(formatTraceparent(quiet.context)!, /-00$/);
  quiet.end();
  assert.equal(mem.spans.length, 3);

  t.propagate = false;
  assert.deepEqual(t.inject({}, srv.context), {});
  assert.equal(t.extract({ traceparent: `00-${TID}-${SID}-01` }), undefined);
});

test('Protobuf: vaste bytes voor KeyValue, negatieve en nul-int64', async () => {
  const kv = (value: Record<string, unknown>, key = 'a') => encodeMessage(OTLP_SCHEMAS.keyValue, { key, value }).toString('hex');
  assert.equal(kv({ stringValue: 'b' }), '0a016112030a0162');
  // int64 -1 is een varint van 10 bytes (twee-complement).
  assert.equal(kv({ intValue: '-1' }, 'n'), '0a016e120b18ffffffffffffffffff01');
  // Een oneof-veld met waarde 0 moet wel gecodeerd worden.
  assert.equal(kv({ intValue: '0' }, 'z'), '0a017a12021800');
  assert.equal(kv({ boolValue: false }, 'f'), '0a016612021000');
});

test('Protobuf: span met fixed64-tijden en hex-id’s, histogram met packed velden', async () => {
  const t = new Tracer();
  const mem = memoryProcessor();
  t.configure({ processors: [mem] });
  const span = t.startSpan('werk', { kind: 'client', parent: parseTraceparent(`00-${TID}-${SID}-01`)!, startNs: 1_700_000_000_000_000_000n });
  span.setAttribute('http.response.status_code', 200);
  span.end(1_700_000_000_500_000_000n);

  const req = decode(encodeMessage(OTLP_SCHEMAS.traces, tracesRequest({ 'service.name': 'servry' }, { name: 's', version: '1' }, mem.spans)));
  const rs = sub(req, 1);
  const resourceAttr = sub(sub(rs, 1), 1);
  assert.equal(str(resourceAttr, 1), 'service.name');
  const s = sub(sub(rs, 2), 2);
  assert.equal(hex(s, 1), TID);
  assert.equal(hex(s, 4), SID);
  assert.equal(str(s, 5), 'werk');
  assert.equal(int(s, 6), 3n); // CLIENT
  assert.equal(int(s, 7), 1_700_000_000_000_000_000n);
  assert.equal(int(s, 8), 1_700_000_000_500_000_000n);
  const attr = sub(s, 9);
  assert.equal(str(attr, 1), 'http.response.status_code');
  assert.equal(int(sub(attr, 2), 3), 200n);

  const reg = new MetricsRegistry();
  reg.histogram('x_duur_seconds', 'Duur', [], [0.1, 1]).observe(0.5);
  const metrics = decode(encodeMessage(OTLP_SCHEMAS.metrics, metricsRequest({}, { name: 's', version: '1' }, (await reg.collect()), 0n, 1n)));
  const metric = subs(sub(sub(metrics, 1), 2), 2).find((m) => str(m, 1) === 'x_duur_seconds')!;
  assert.equal(str(metric, 3), 's');
  const dp = sub(sub(metric, 9), 1);
  assert.equal(int(dp, 4), 1n); // count (fixed64)
  const buckets = dp.get(6)![0] as Buffer; // packed fixed64
  assert.deepEqual([0, 8, 16].map((o) => buckets.readBigUInt64LE(o)), [0n, 1n, 0n]);
  assert.equal((dp.get(7)![0] as Buffer).readDoubleLE(8), 1); // packed double
});

test('Metrics naar OTLP: tellers zonder _total, histogrammen per bucket, eenheden', async () => {
  const reg = new MetricsRegistry();
  reg.counter('x_verzoeken_total', 'Verzoeken', ['route']).inc({ route: '/a' }, 3);
  reg.gauge('x_open', 'Open').set(7);
  const h = reg.histogram('x_duur_seconds', 'Duur', ['route'], [0.1, 1]);
  for (const v of [0.05, 0.5, 5]) h.observe(v, { route: '/a' });

  const model = metricsRequest({ 'service.name': 'servry' }, { name: 's', version: '1' }, (await reg.collect()), 10n, 20n) as {
    resourceMetrics: Array<{ scopeMetrics: Array<{ metrics: Array<Record<string, any>> }> }>;
  };
  const metrics = model.resourceMetrics[0].scopeMetrics[0].metrics;
  const byName = Object.fromEntries(metrics.map((m) => [m.name, m]));
  assert.ok(!byName.x_verzoeken_total);
  assert.deepEqual(byName.x_verzoeken.sum.dataPoints[0].attributes, [{ key: 'route', value: { stringValue: '/a' } }]);
  assert.equal(byName.x_verzoeken.sum.dataPoints[0].asDouble, 3);
  assert.equal(byName.x_verzoeken.sum.isMonotonic, true);
  assert.equal(byName.x_verzoeken.sum.aggregationTemporality, 2);
  assert.equal(byName.x_open.gauge.dataPoints[0].asDouble, 7);
  const dp = byName.x_duur_seconds.histogram.dataPoints[0];
  assert.equal(byName.x_duur_seconds.unit, 's');
  assert.deepEqual(dp.explicitBounds, [0.1, 1]);
  assert.deepEqual(dp.bucketCounts, ['1', '1', '1']);
  assert.equal(dp.count, '3');
  assert.equal(dp.startTimeUnixNano, '10');
  assert.deepEqual(dp.attributes, [{ key: 'route', value: { stringValue: '/a' } }]);
});

test('Logger: JSON-regels met trace_id en exception-attributen, tekst met stacktrace', async () => {
  const lines: Array<{ line: string; level: LogLevel }> = [];
  const mem = memoryProcessor();
  log.configure({ format: 'json', write: (line, level) => lines.push({ line, level }) });
  tracer.configure({ processors: [mem] });
  try {
    await tracer.inSpan('verzoek', {}, (span) => {
      log.info('Zaak aangemaakt', { 'servry.case': 'CS1' });
      log.error('Mislukt', { error: new RangeError('te groot') });
      log.debug('Niet zichtbaar op niveau info');
      return span;
    });
    const span = mem.spans[0];
    assert.equal(lines.length, 2);
    const info = JSON.parse(lines[0].line);
    assert.equal(info.level, 'INFO');
    assert.equal(info.msg, 'Zaak aangemaakt');
    assert.equal(info.trace_id, span.context.traceId);
    assert.equal(info.span_id, span.context.spanId);
    assert.equal(info['servry.case'], 'CS1');
    assert.ok(!Number.isNaN(Date.parse(info.time)));
    const err = JSON.parse(lines[1].line);
    assert.equal(lines[1].level, 'error');
    assert.equal(err['exception.type'], 'RangeError');
    assert.match(err['exception.stacktrace'], /RangeError: te groot/);

    log.configure({ format: 'text' });
    log.warn('Let op', { error: new Error('details') });
    assert.match(lines[2].line, /^Let op\nError: details/);
  } finally {
    log.reset();
    tracer.reset();
  }
});

test('Omgeving: endpoints, protocol, headers en uitzetten volgens de OTel-specificatie', async () => {
  const w: string[] = [];
  assert.equal(signalConfig({}, 'traces', w), null, 'zonder endpoint uit');
  assert.equal(signalConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318/' }, 'traces', w)!.url, 'http://c:4318/v1/traces');
  assert.equal(signalConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318' }, 'logs', w)!.protocol, 'http/protobuf');
  assert.equal(
    signalConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318', OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'https://m.example/push' }, 'metrics', w)!.url,
    'https://m.example/push',
    'endpoint per signaal precies zoals opgegeven',
  );
  assert.equal(signalConfig({ OTEL_TRACES_EXPORTER: 'otlp' }, 'traces', w)!.url, 'http://localhost:4318/v1/traces');
  assert.equal(signalConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318', OTEL_TRACES_EXPORTER: 'none' }, 'traces', w), null);
  assert.equal(signalConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318', OTEL_METRICS_EXPORTER: 'prometheus' }, 'metrics', w), null);
  assert.deepEqual(w, []);

  assert.equal(signalConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4317', OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' }, 'traces', w), null);
  assert.match(w[0], /gRPC wordt niet ondersteund/);

  const cfg = signalConfig(
    {
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318',
      OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer%20abc,x-team=servry,kapot',
      OTEL_EXPORTER_OTLP_TRACES_HEADERS: 'x-team=tracing',
      OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip',
      OTEL_EXPORTER_OTLP_TIMEOUT: '2500',
    },
    'traces',
    [],
  )!;
  assert.deepEqual(cfg.headers, { authorization: 'Bearer abc', 'x-team': 'tracing' });
  assert.equal(cfg.compression, 'gzip');
  assert.equal(cfg.timeoutMs, 2500);

  assert.deepEqual(parseKeyValueList('a=1, b = twee%2Cdrie ,=x,c'), { a: '1', b: 'twee,drie' });
  const res = buildResource({ OTEL_RESOURCE_ATTRIBUTES: 'service.name=uit-attributen,deployment.environment.name=test%20omgeving', OTEL_SERVICE_NAME: 'servry-prod' }, '1.2.3');
  assert.equal(res['service.name'], 'servry-prod');
  assert.equal(res['deployment.environment.name'], 'test omgeving');
  assert.equal(res['service.version'], '1.2.3');
  assert.match(String(res['service.instance.id']), /^[0-9a-f-]{36}$/);

  const quiet: string[] = [];
  const off = setupTelemetry({ env: { OTEL_SDK_DISABLED: 'true', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318' }, write: (l) => quiet.push(l) });
  assert.equal(off.traces, null);
  assert.equal(off.metrics, null);
  assert.match(off.describe()[0], /OTEL_SDK_DISABLED/);
  await off.shutdown();

  const warned: string[] = [];
  const bad = setupTelemetry({
    env: { OTEL_PROPAGATORS: 'b3', OTEL_TRACES_SAMPLER: 'onbekend', SERVRY_LOG_FORMAT: 'xml' },
    write: (l) => warned.push(l),
  });
  assert.equal(tracer.propagate, false);
  assert.equal(bad.warnings.length, 3);
  assert.equal(warned.length, 3, 'waarschuwingen staan ook in de log');
  await bad.shutdown();
  assert.equal(tracer.propagate, true, 'shutdown zet de tracer terug');
  assert.equal(log.format, 'text');
});

test('OTLP-exporter probeert opnieuw bij 503 (met Retry-After), niet bij 400', async () => {
  const statuses = [503, 200];
  let calls = 0;
  const fake: typeof fetch = async () => {
    calls++;
    const status = statuses.shift() ?? 400;
    return new Response(null, { status, headers: status === 503 ? { 'retry-after': '0' } : {} });
  };
  const exp = new OtlpExporter('traces', { url: 'http://c:4318/v1/traces', protocol: 'http/json', fetch: fake });
  assert.deepEqual(await exp.export({ resourceSpans: [] }), { ok: true });
  assert.equal(calls, 2);
  assert.deepEqual(await exp.export({ resourceSpans: [] }), { ok: false, error: 'HTTP 400' });
  assert.equal(calls, 3);
  assert.throws(() => new OtlpExporter('traces', { url: 'file:///etc/passwd', protocol: 'http/json' }), /http of https/);
});

test('Batchwachtrij: volle wachtrij gooit weg, flush exporteert in batches', async () => {
  const batches: number[][] = [];
  const failures: string[] = [];
  let fail = false;
  const q = new BatchQueue<number>(
    async (items) => {
      batches.push(items);
      return fail ? { ok: false, error: 'stuk' } : { ok: true };
    },
    { maxQueueSize: 3, maxExportBatchSize: 2, scheduledDelayMs: 60_000 },
    (e) => failures.push(e),
  );
  q.add(1);
  q.add(2); // batch vol: export start
  await q.flush();
  for (const n of [3, 4, 5, 6]) q.add(n); // 6 valt weg
  fail = true;
  await q.shutdown();
  q.add(7); // na shutdown genegeerd
  assert.deepEqual(batches, [[1, 2], [3, 4], [5]]);
  assert.deepEqual({ exported: q.exported, failed: q.failed, dropped: q.dropped }, { exported: 2, failed: 3, dropped: 1 });
  assert.deepEqual(failures, ['stuk', 'stuk']);
});
