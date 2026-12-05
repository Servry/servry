// SPDX-License-Identifier: AGPL-3.0-or-later
// Prometheus-metrics zonder afhankelijkheden: tellers, meters en histogrammen in het tekstformaat 0.0.4.
// Dat formaat lezen Prometheus, de Prometheus Operator (ServiceMonitor), Thanos, Cortex en de OpenTelemetry Collector.
// Dezelfde metrics kunnen ook via OTLP worden gepusht (zie otel/otlp.ts).

import { log } from './otel/log.ts';

export type Labels = Record<string, string>;

export interface MetricSample {
  labels?: Labels;
  value: number;
  /** Achtervoegsel op de naam, bijv. '_bucket', '_sum' of '_count' bij histogrammen. */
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
    if (!allowed.includes(k)) throw new Error(`Metric '${metric}' kent geen label '${k}'`);
  }
}

abstract class Metric {
  readonly name: string;
  readonly help: string;
  readonly labelNames: string[];

  constructor(name: string, help: string, labelNames: string[] = []) {
    if (!METRIC_NAME.test(name)) throw new Error(`Ongeldige metricnaam '${name}'`);
    for (const l of labelNames) if (!LABEL_NAME.test(l) || l === 'le') throw new Error(`Ongeldige labelnaam '${l}'`);
    this.name = name;
    this.help = help;
    this.labelNames = labelNames;
  }

  abstract collect(): MetricFamily;
}

export class Counter extends Metric {
  private values = new Map<string, { labels: Labels; value: number }>();

  inc(labels: Labels = {}, by = 1): void {
    if (by < 0) throw new Error('Een teller kan alleen omhoog');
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

/** Verzameling metrics van één platform. Modules leveren extra metrics via een collector, die bij elke scrape draait. */
export class MetricsRegistry {
  private metrics = new Map<string, Metric>();
  private collectors: Collector[] = [];

  private getOrCreate<T extends Metric>(name: string, make: () => T, kind: new (...args: never[]) => T): T {
    const existing = this.metrics.get(name);
    if (existing) {
      if (!(existing instanceof kind)) throw new Error(`Metric '${name}' bestaat al met een ander type`);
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
   * Alle metrics als families: voor /metrics (Prometheus) en voor OTLP-export. Een collector die faalt, slaat
   * alleen zijn eigen metrics over. Ongeldige of dubbele namen vallen weg (de eerste wint).
   */
  async collect(): Promise<MetricFamily[]> {
    const families: MetricFamily[] = [...this.metrics.values()].map((m) => m.collect());
    let failures = 0;
    for (const c of this.collectors) {
      try {
        families.push(...(await c()));
      } catch (err) {
        failures++;
        log.error('Metrics-collector faalde', { error: err });
      }
    }
    families.push({ name: 'servry_metrics_collector_failures', help: 'Aantal collectors dat bij deze scrape faalde', type: 'gauge', samples: [{ value: failures }] });
    const seen = new Set<string>();
    return families.filter((f) => {
      if (!METRIC_NAME.test(f.name) || seen.has(f.name)) return false;
      seen.add(f.name);
      return true;
    });
  }

  /** Alle metrics als Prometheus-tekst (formaat 0.0.4). */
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

/** Standaardmetrics van het proces, met dezelfde namen als de gangbare Prometheus-clients. */
export function processMetrics(): MetricFamily[] {
  const cpu = process.cpuUsage();
  const mem = process.memoryUsage();
  return [
    { name: 'process_cpu_user_seconds_total', help: 'CPU-tijd in gebruikersmodus', type: 'counter', samples: [{ value: cpu.user / 1e6 }] },
    { name: 'process_cpu_system_seconds_total', help: 'CPU-tijd in systeemmodus', type: 'counter', samples: [{ value: cpu.system / 1e6 }] },
    { name: 'process_resident_memory_bytes', help: 'Werkgeheugen (RSS) in bytes', type: 'gauge', samples: [{ value: mem.rss }] },
    { name: 'process_start_time_seconds', help: 'Starttijd van het proces (Unix-tijd)', type: 'gauge', samples: [{ value: Math.round(Date.now() / 1000 - process.uptime()) }] },
    { name: 'nodejs_heap_size_used_bytes', help: 'Gebruikte heap van Node.js', type: 'gauge', samples: [{ value: mem.heapUsed }] },
    { name: 'nodejs_heap_size_total_bytes', help: 'Totale heap van Node.js', type: 'gauge', samples: [{ value: mem.heapTotal }] },
  ];
}
