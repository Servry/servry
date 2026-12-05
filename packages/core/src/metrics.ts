// SPDX-License-Identifier: AGPL-3.0-or-later
// Prometheus metrics without dependencies: counters, gauges and histograms in text format 0.0.4.
// Prometheus, the Prometheus Operator (ServiceMonitor), Thanos, Cortex and the OpenTelemetry Collector read that format.
// The same metrics can also be pushed through OTLP (see otel/otlp.ts).

import { log } from './otel/log.ts';

export type Labels = Record<string, string>;

export interface MetricSample {
  labels?: Labels;
  value: number;
  /** Suffix on the name, e.g. '_bucket', '_sum' or '_count' for histograms. */
  suffix?: string;
}

export interface MetricFamily {
  name: string;
  help: string;
  type: 'counter' | 'gauge' | 'histogram';
  samples: MetricSample[];
}

const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const escapeLabel = (v: string): string => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const escapeHelp = (v: string): string => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');

function formatValue(n: number): string {
  if (Number.isNaN(n)) return 'NaN';
  if (n === Infinity) return '+Inf';
  if (n === -Infinity) return '-Inf';
  return String(n);
}

function formatLabels(labels: Labels | undefined): string {
  const entries = Object.entries(labels ?? {});
  if (!entries.length) return '';
  return `{${entries.map(([k, v]) => `${k}="${escapeLabel(String(v))}"`).join(',')}}`;
}

const keyOf = (labels: Labels): string =>
  JSON.stringify(Object.entries(labels).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

function checkLabels(metric: string, allowed: string[], labels: Labels): void {
  for (const k of Object.keys(labels)) {
    if (!allowed.includes(k)) throw new Error(`Metric '${metric}' has no label '${k}'`);
  }
}

abstract class Metric {
  readonly name: string;
  readonly help: string;
  readonly labelNames: string[];

  constructor(name: string, help: string, labelNames: string[] = []) {
    if (!METRIC_NAME.test(name)) throw new Error(`Invalid metric name '${name}'`);
    for (const l of labelNames) if (!LABEL_NAME.test(l) || l === 'le') throw new Error(`Invalid label name '${l}'`);
    this.name = name;
    this.help = help;
    this.labelNames = labelNames;
  }

  abstract collect(): MetricFamily;
}

export class Counter extends Metric {
  private values = new Map<string, { labels: Labels; value: number }>();

  inc(labels: Labels = {}, by = 1): void {
    if (by < 0) throw new Error('A counter can only go up');
    checkLabels(this.name, this.labelNames, labels);
    const k = keyOf(labels);
    const e = this.values.get(k);
    if (e) e.value += by;
    else this.values.set(k, { labels: { ...labels }, value: by });
  }

  get(labels: Labels = {}): number {
    return this.values.get(keyOf(labels))?.value ?? 0;
  }

  collect(): MetricFamily {
    return { name: this.name, help: this.help, type: 'counter', samples: [...this.values.values()].map((e) => ({ labels: e.labels, value: e.value })) };
  }
}

export class Gauge extends Metric {
  private values = new Map<string, { labels: Labels; value: number }>();

  set(value: number, labels: Labels = {}): void {
    checkLabels(this.name, this.labelNames, labels);
    this.values.set(keyOf(labels), { labels: { ...labels }, value });
  }

  collect(): MetricFamily {
    return { name: this.name, help: this.help, type: 'gauge', samples: [...this.values.values()].map((e) => ({ labels: e.labels, value: e.value })) };
  }
}

export const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export class Histogram extends Metric {
  readonly buckets: number[];
  private values = new Map<string, { labels: Labels; counts: number[]; sum: number; count: number }>();

  constructor(name: string, help: string, labelNames: string[] = [], buckets = DEFAULT_BUCKETS) {
    super(name, help, labelNames);
    this.buckets = [...buckets].sort((a, b) => a - b);
  }

  observe(value: number, labels: Labels = {}): void {
    checkLabels(this.name, this.labelNames, labels);
    const k = keyOf(labels);
    let e = this.values.get(k);
    if (!e) {
      e = { labels: { ...labels }, counts: this.buckets.map(() => 0), sum: 0, count: 0 };
      this.values.set(k, e);
    }
    for (let i = 0; i < this.buckets.length; i++) if (value <= this.buckets[i]) e.counts[i]++;
    e.sum += value;
    e.count++;
  }

  collect(): MetricFamily {
    const samples: MetricSample[] = [];
    for (const e of this.values.values()) {
      this.buckets.forEach((b, i) => samples.push({ suffix: '_bucket', labels: { ...e.labels, le: formatValue(b) }, value: e.counts[i] }));
      samples.push({ suffix: '_bucket', labels: { ...e.labels, le: '+Inf' }, value: e.count });
      samples.push({ suffix: '_sum', labels: e.labels, value: e.sum });
      samples.push({ suffix: '_count', labels: e.labels, value: e.count });
    }
    return { name: this.name, help: this.help, type: 'histogram', samples };
  }
}

export type Collector = () => MetricFamily[] | Promise<MetricFamily[]>;

/** The metrics of one platform. Modules add metrics through a collector, which runs on every scrape. */
export class MetricsRegistry {
  private metrics = new Map<string, Metric>();
  private collectors: Collector[] = [];

  private getOrCreate<T extends Metric>(name: string, make: () => T, kind: new (...args: never[]) => T): T {
    const existing = this.metrics.get(name);
    if (existing) {
      if (!(existing instanceof kind)) throw new Error(`Metric '${name}' already exists with another type`);
      return existing as T;
    }
    const m = make();
    this.metrics.set(name, m);
    return m;
  }

  counter(name: string, help: string, labelNames: string[] = []): Counter {
    return this.getOrCreate(name, () => new Counter(name, help, labelNames), Counter);
  }

  gauge(name: string, help: string, labelNames: string[] = []): Gauge {
    return this.getOrCreate(name, () => new Gauge(name, help, labelNames), Gauge);
  }

  histogram(name: string, help: string, labelNames: string[] = [], buckets?: number[]): Histogram {
    return this.getOrCreate(name, () => new Histogram(name, help, labelNames, buckets), Histogram);
  }

  addCollector(fn: Collector): void {
    this.collectors.push(fn);
  }

  /**
   * All metrics as families: for /metrics (Prometheus) and for OTLP export. A failing collector only skips
   * its own metrics. Invalid or duplicate names are dropped (the first one wins).
   */
  async collect(): Promise<MetricFamily[]> {
    const families: MetricFamily[] = [...this.metrics.values()].map((m) => m.collect());
    let failures = 0;
    for (const c of this.collectors) {
      try {
        families.push(...(await c()));
      } catch (err) {
        failures++;
        log.error('Metrics collector failed', { error: err });
      }
    }
    families.push({ name: 'servry_metrics_collector_failures', help: 'Number of collectors that failed during this scrape', type: 'gauge', samples: [{ value: failures }] });
    const seen = new Set<string>();
    return families.filter((f) => {
      if (!METRIC_NAME.test(f.name) || seen.has(f.name)) return false;
      seen.add(f.name);
      return true;
    });
  }

  /** All metrics as Prometheus text (format 0.0.4). */
  async render(): Promise<string> {
    const lines: string[] = [];
    for (const f of await this.collect()) {
      lines.push(`# HELP ${f.name} ${escapeHelp(f.help)}`);
      lines.push(`# TYPE ${f.name} ${f.type}`);
      for (const s of f.samples) lines.push(`${f.name}${s.suffix ?? ''}${formatLabels(s.labels)} ${formatValue(s.value)}`);
    }
    return lines.join('\n') + '\n';
  }
}

/** Standard process metrics, with the same names as the common Prometheus clients. */
export function processMetrics(): MetricFamily[] {
  const cpu = process.cpuUsage();
  const mem = process.memoryUsage();
  return [
    { name: 'process_cpu_user_seconds_total', help: 'CPU time in user mode', type: 'counter', samples: [{ value: cpu.user / 1e6 }] },
    { name: 'process_cpu_system_seconds_total', help: 'CPU time in system mode', type: 'counter', samples: [{ value: cpu.system / 1e6 }] },
    { name: 'process_resident_memory_bytes', help: 'Resident memory (RSS) in bytes', type: 'gauge', samples: [{ value: mem.rss }] },
    { name: 'process_start_time_seconds', help: 'Start time of the process (Unix time)', type: 'gauge', samples: [{ value: Math.round(Date.now() / 1000 - process.uptime()) }] },
    { name: 'nodejs_heap_size_used_bytes', help: 'Node.js heap used', type: 'gauge', samples: [{ value: mem.heapUsed }] },
    { name: 'nodejs_heap_size_total_bytes', help: 'Node.js heap total', type: 'gauge', samples: [{ value: mem.heapTotal }] },
  ];
}
