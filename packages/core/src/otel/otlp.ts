// SPDX-License-Identifier: AGPL-3.0-or-later
// OTLP-export (OpenTelemetry Protocol) over HTTP: http/protobuf (standaard in de OTel-specificatie) of
// http/json. Werkt met de OpenTelemetry Collector en met elke backend die OTLP/HTTP ontvangt, zoals
// Jaeger, Grafana Tempo, Loki, Mimir, Prometheus (OTLP-receiver) en de meeste commerciële platforms.

import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { MetricFamily, Labels } from '../metrics.ts';
import { encodeMessage, OTLP_SCHEMAS } from './proto.ts';
import type { Attributes, AttributeValue, Span, SpanProcessor } from './trace.ts';
import type { LogProcessor, LogRecord } from './log.ts';
import { SEVERITY } from './log.ts';

export type Signal = 'traces' | 'metrics' | 'logs';
export type Protocol = 'http/protobuf' | 'http/json';
type Model = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------
// Resource

/**
 * Leest een lijst 'sleutel=waarde,sleutel2=waarde2' zoals in OTEL_RESOURCE_ATTRIBUTES en
 * OTEL_EXPORTER_OTLP_HEADERS. Waarden zijn percent-gecodeerd (W3C Baggage-notatie); ongeldige paren vervallen.
 */
export function parseKeyValueList(input: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (input ?? '').split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i).trim();
    const raw = part.slice(i + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

/** De resource van dit proces: wie de telemetrie stuurt (service.name, versie, instantie, runtime). */
export function buildResource(env: Record<string, string | undefined>, serviceVersion: string): Attributes {
  const fromEnv = parseKeyValueList(env.OTEL_RESOURCE_ATTRIBUTES);
  return {
    'service.version': serviceVersion,
    'service.instance.id': randomUUID(),
    'process.runtime.name': 'nodejs',
    'process.runtime.version': process.versions.node,
    'process.pid': process.pid,
    ...fromEnv,
    'service.name': env.OTEL_SERVICE_NAME || fromEnv['service.name'] || 'servry',
    'telemetry.sdk.name': 'servry',
    'telemetry.sdk.language': 'nodejs',
    'telemetry.sdk.version': serviceVersion,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Model (OTLP/JSON-vorm; zie proto.ts)

/** Doubles die JSON niet kent (NaN, oneindig) als string, zoals de protobuf-JSON-mapping voorschrijft. */
const dbl = (v: number): number | string => (Number.isFinite(v) ? v : Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity');

export function anyValue(v: AttributeValue): Model {
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { boolValue: v };
  if (typeof v === 'number') return Number.isSafeInteger(v) ? { intValue: String(v) } : { doubleValue: dbl(v) };
  return { arrayValue: { values: (v as AttributeValue[]).map((x) => anyValue(x)) } };
}

export function keyValues(attrs: Attributes | Labels): Model[] {
  const out: Model[] = [];
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    out.push({ key, value: anyValue(value) });
  }
  return out;
}

const KIND = { internal: 1, server: 2, client: 3, producer: 4, consumer: 5 } as const;
const STATUS = { unset: 0, ok: 1, error: 2 } as const;

export interface Scope {
  name: string;
  version: string;
}

function spanModel(s: Span): Model {
  return {
    traceId: s.context.traceId,
    spanId: s.context.spanId,
    ...(s.context.traceState ? { traceState: s.context.traceState } : {}),
    ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
    name: s.name,
    kind: KIND[s.kind],
    startTimeUnixNano: s.startNs.toString(),
    endTimeUnixNano: (s.endNs ?? s.startNs).toString(),
    attributes: keyValues(s.attributes),
    events: s.events.map((e) => ({ timeUnixNano: e.timeNs.toString(), name: e.name, attributes: keyValues(e.attributes) })),
    links: s.links.map((l) => ({
      traceId: l.context.traceId,
      spanId: l.context.spanId,
      ...(l.context.traceState ? { traceState: l.context.traceState } : {}),
      attributes: keyValues(l.attributes ?? {}),
    })),
    status: { code: STATUS[s.status.code], ...(s.status.message ? { message: s.status.message } : {}) },
  };
}

export function tracesRequest(resource: Attributes, scope: Scope, spans: Span[]): Model {
  return { resourceSpans: [{ resource: { attributes: keyValues(resource) }, scopeSpans: [{ scope, spans: spans.map(spanModel) }] }] };
}

function logModel(r: LogRecord): Model {
  const t = r.timeNs.toString();
  return {
    timeUnixNano: t,
    observedTimeUnixNano: t,
    severityNumber: SEVERITY[r.level],
    severityText: r.level.toUpperCase(),
    body: { stringValue: r.message },
    attributes: keyValues(r.attributes),
    ...(r.traceId ? { traceId: r.traceId, spanId: r.spanId, flags: r.sampled ? 1 : 0 } : {}),
  };
}

export function logsRequest(resource: Attributes, scope: Scope, records: LogRecord[]): Model {
  return { resourceLogs: [{ resource: { attributes: keyValues(resource) }, scopeLogs: [{ scope, logRecords: records.map(logModel) }] }] };
}

/** OTLP-naam en -eenheid bij een Prometheus-naam: zonder '_total' (de Collector voegt dat bij Prometheus weer toe). */
export function otlpMetricName(f: Pick<MetricFamily, 'name' | 'type'>): { name: string; unit: string } {
  const name = f.type === 'counter' ? f.name.replace(/_total$/, '') : f.name;
  const unit = /_seconds$/.test(name) ? 's' : /_bytes$/.test(name) ? 'By' : '';
  return { name, unit };
}

const labelKey = (labels: Labels): string => JSON.stringify(Object.entries(labels).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

function histogramPoints(f: MetricFamily, start: string, time: string): Model[] {
  const groups = new Map<string, { labels: Labels; buckets: Map<number, number>; sum: number; count: number }>();
  for (const s of f.samples) {
    const labels: Labels = { ...(s.labels ?? {}) };
    const le = labels.le;
    delete labels.le;
    const k = labelKey(labels);
    let g = groups.get(k);
    if (!g) {
      g = { labels, buckets: new Map(), sum: 0, count: 0 };
      groups.set(k, g);
    }
    if (s.suffix === '_bucket' && le !== undefined && le !== '+Inf') g.buckets.set(Number(le), s.value);
    else if (s.suffix === '_sum') g.sum = s.value;
    else if (s.suffix === '_count') g.count = s.value;
  }
  return [...groups.values()].map((g) => {
    const bounds = [...g.buckets.keys()].sort((a, b) => a - b);
    // Prometheus telt cumulatief (alles ≤ grens); OTLP telt per bucket, met een laatste bucket tot +Inf.
    const counts: number[] = [];
    let prev = 0;
    for (const b of bounds) {
      const cum = g.buckets.get(b) ?? prev;
      counts.push(Math.max(0, cum - prev));
      prev = cum;
    }
    counts.push(Math.max(0, g.count - prev));
    return {
      attributes: keyValues(g.labels),
      startTimeUnixNano: start,
      timeUnixNano: time,
      count: String(g.count),
      sum: dbl(g.sum),
      bucketCounts: counts.map(String),
      explicitBounds: bounds,
    };
  });
}

function metricModel(f: MetricFamily, start: string, time: string): Model | null {
  const { name, unit } = otlpMetricName(f);
  const base = { name, description: f.help, ...(unit ? { unit } : {}) };
  const number = (withStart: boolean) =>
    f.samples.map((s) => ({
      attributes: keyValues(s.labels ?? {}),
      ...(withStart ? { startTimeUnixNano: start } : {}),
      timeUnixNano: time,
      asDouble: dbl(s.value),
    }));
  if (f.type === 'counter') return { ...base, sum: { dataPoints: number(true), aggregationTemporality: 2, isMonotonic: true } };
  if (f.type === 'gauge') return { ...base, gauge: { dataPoints: number(false) } };
  if (f.type === 'histogram') return { ...base, histogram: { dataPoints: histogramPoints(f, start, time), aggregationTemporality: 2 } };
  return null;
}

/** Zet Prometheus-families om naar OTLP-metrics met cumulatieve temporaliteit (zoals Prometheus zelf telt). */
export function metricsRequest(resource: Attributes, scope: Scope, families: MetricFamily[], startNs: bigint, timeNs: bigint): Model {
  const start = startNs.toString();
  const time = timeNs.toString();
  const metrics = families.filter((f) => f.samples.length).map((f) => metricModel(f, start, time)).filter((m) => m !== null);
  return { resourceMetrics: [{ resource: { attributes: keyValues(resource) }, scopeMetrics: [{ scope, metrics }] }] };
}

// ---------------------------------------------------------------------------------------------------------
// Exporter

export interface ExportResult {
  ok: boolean;
  error?: string;
}

export interface ExporterOptions {
  url: string;
  protocol: Protocol;
  headers?: Record<string, string>;
  timeoutMs?: number;
  compression?: 'gzip' | 'none';
  fetch?: typeof fetch;
  /** Totaal aantal pogingen bij een tijdelijke fout (standaard 3). */
  attempts?: number;
}

/** Statuscodes waarbij OTLP opnieuw proberen voorschrijft. */
const RETRYABLE = new Set([429, 502, 503, 504]);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms).unref());

export class OtlpExporter {
  readonly signal: Signal;
  readonly url: string;
  readonly protocol: Protocol;
  private opts: ExporterOptions;

  constructor(signal: Signal, opts: ExporterOptions) {
    const u = new URL(opts.url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`OTLP-endpoint moet http of https zijn: ${opts.url}`);
    this.signal = signal;
    this.url = u.toString();
    this.protocol = opts.protocol;
    this.opts = opts;
  }

  encode(model: Model): Buffer {
    return this.protocol === 'http/json' ? Buffer.from(JSON.stringify(model), 'utf8') : encodeMessage(OTLP_SCHEMAS[this.signal], model);
  }

  async export(model: Model): Promise<ExportResult> {
    const f = this.opts.fetch ?? fetch;
    let body = this.encode(model);
    const headers: Record<string, string> = {
      ...(this.opts.headers ?? {}),
      'content-type': this.protocol === 'http/json' ? 'application/json' : 'application/x-protobuf',
    };
    if (this.opts.compression === 'gzip') {
      body = gzipSync(body);
      headers['content-encoding'] = 'gzip';
    }
    const timeoutMs = this.opts.timeoutMs ?? 10_000;
    const deadline = Date.now() + timeoutMs;
    const attempts = Math.max(1, this.opts.attempts ?? 3);
    let error = 'onbekende fout';
    for (let attempt = 0; attempt < attempts; attempt++) {
      let retryAfterMs: number | null = null;
      try {
        const res = await f(this.url, {
          method: 'POST',
          headers,
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        });
        await res.arrayBuffer().catch(() => undefined);
        if (res.ok) return { ok: true };
        error = `HTTP ${res.status}`;
        if (!RETRYABLE.has(res.status)) return { ok: false, error };
        const ra = Number(res.headers.get('retry-after'));
        if (Number.isFinite(ra) && ra >= 0) retryAfterMs = ra * 1000;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      const wait = Math.min(retryAfterMs ?? 500 * 2 ** attempt * (0.8 + Math.random() * 0.4), 5000);
      if (attempt === attempts - 1 || Date.now() + wait >= deadline) break;
      await sleep(wait);
    }
    return { ok: false, error };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Batching

export interface BatchOptions {
  maxQueueSize?: number;
  maxExportBatchSize?: number;
  scheduledDelayMs?: number;
}

export interface ExportStats {
  exported: number;
  failed: number;
  dropped: number;
}

/**
 * Wachtrij die items in batches exporteert, volgens de BatchSpanProcessor uit de OTel-specificatie:
 * export na de ingestelde vertraging of zodra een batch vol is. Bij een volle wachtrij vallen nieuwe items weg
 * (geteld in 'dropped'), zodat een trage Collector het geheugen van Servry niet laat vollopen.
 */
export class BatchQueue<T> implements ExportStats {
  exported = 0;
  failed = 0;
  dropped = 0;
  private queue: T[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly maxQueue: number;
  private readonly maxBatch: number;
  private readonly delay: number;
  private exportFn: (items: T[]) => Promise<ExportResult>;
  private onFailure: (error: string) => void;

  constructor(exportFn: (items: T[]) => Promise<ExportResult>, opts: BatchOptions = {}, onFailure: (error: string) => void = () => undefined) {
    this.exportFn = exportFn;
    this.onFailure = onFailure;
    this.maxQueue = Math.max(1, opts.maxQueueSize ?? 2048);
    this.maxBatch = Math.max(1, Math.min(opts.maxExportBatchSize ?? 512, this.maxQueue));
    this.delay = Math.max(0, opts.scheduledDelayMs ?? 5000);
  }

  get size(): number {
    return this.queue.length;
  }

  add(item: T): void {
    if (this.closed) return;
    if (this.queue.length >= this.maxQueue) {
      this.dropped++;
      return;
    }
    this.queue.push(item);
    if (this.queue.length >= this.maxBatch) void this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.delay);
      this.timer.unref();
    }
  }

  /** Exporteert alles wat in de wachtrij staat. Gelijktijdige aanroepen lopen na elkaar. */
  flush(): Promise<void> {
    const run = async () => {
      while (this.queue.length) {
        const batch = this.queue.splice(0, this.maxBatch);
        const res = await this.exportFn(batch).catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        if (res.ok) this.exported += batch.length;
        else {
          this.failed += batch.length;
          this.onFailure(res.error ?? 'onbekende fout');
        }
      }
    };
    this.chain = this.chain.then(run, run);
    return this.chain;
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.flush();
  }
}

export class BatchSpanProcessor implements SpanProcessor {
  readonly queue: BatchQueue<Span>;

  constructor(exporter: OtlpExporter, resource: Attributes, scope: Scope, opts: BatchOptions = {}, onFailure?: (error: string) => void) {
    this.queue = new BatchQueue((spans) => exporter.export(tracesRequest(resource, scope, spans)), opts, onFailure);
  }

  onEnd(span: Span): void {
    this.queue.add(span);
  }

  forceFlush(): Promise<void> {
    return this.queue.flush();
  }

  shutdown(): Promise<void> {
    return this.queue.shutdown();
  }
}

export class BatchLogProcessor implements LogProcessor {
  readonly queue: BatchQueue<LogRecord>;

  constructor(exporter: OtlpExporter, resource: Attributes, scope: Scope, opts: BatchOptions = {}, onFailure?: (error: string) => void) {
    this.queue = new BatchQueue((records) => exporter.export(logsRequest(resource, scope, records)), opts, onFailure);
  }

  onEmit(record: LogRecord): void {
    this.queue.add(record);
  }

  forceFlush(): Promise<void> {
    return this.queue.flush();
  }

  shutdown(): Promise<void> {
    return this.queue.shutdown();
  }
}

/** Stuurt periodiek alle metrics als OTLP (push), naast /metrics voor Prometheus (pull). */
export class PeriodicMetricReader implements ExportStats {
  exported = 0;
  failed = 0;
  dropped = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private readonly startNs: bigint;
  private exporter: OtlpExporter;
  private resource: Attributes;
  private scope: Scope;
  private collect: () => MetricFamily[] | Promise<MetricFamily[]>;
  private intervalMs: number;
  private onFailure: (error: string) => void;

  constructor(
    exporter: OtlpExporter,
    resource: Attributes,
    scope: Scope,
    collect: () => MetricFamily[] | Promise<MetricFamily[]>,
    opts: { intervalMs?: number; startNs: bigint },
    onFailure: (error: string) => void = () => undefined,
  ) {
    this.exporter = exporter;
    this.resource = resource;
    this.scope = scope;
    this.collect = collect;
    this.intervalMs = Math.max(1000, opts.intervalMs ?? 60_000);
    this.startNs = opts.startNs;
    this.onFailure = onFailure;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.forceFlush(), this.intervalMs);
    this.timer.unref();
  }

  forceFlush(): Promise<void> {
    if (!this.running) {
      this.running = (async () => {
        let model: Model;
        try {
          model = metricsRequest(this.resource, this.scope, await this.collect(), this.startNs, BigInt(Date.now()) * 1_000_000n);
        } catch (err) {
          this.failed++;
          this.onFailure(err instanceof Error ? err.message : String(err));
          return;
        }
        const res = await this.exporter.export(model);
        if (res.ok) this.exported++;
        else {
          this.failed++;
          this.onFailure(res.error ?? 'onbekende fout');
        }
      })().finally(() => (this.running = null));
    }
    return this.running;
  }

  async shutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
    await this.forceFlush();
  }
}
