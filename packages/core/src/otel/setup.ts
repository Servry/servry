// SPDX-License-Identifier: AGPL-3.0-or-later
// OpenTelemetry instellen met de standaard OTEL_*-omgevingsvariabelen uit de OTel-specificatie, zodat
// Servry zonder extra configuratie past in een omgeving met een OpenTelemetry Collector of de
// OpenTelemetry Operator (die deze variabelen in de pod zet).
//
// Ondersteund: OTLP over HTTP (http/protobuf en http/json) voor traces, metrics en logs; W3C Trace Context;
// de standaard-samplers. Niet ondersteund: OTLP over gRPC en het doorgeven van baggage.

import type { MetricFamily, MetricsRegistry } from '../metrics.ts';
import { log, type LogFormat, type LogLevel, type LogWriter } from './log.ts';
import {
  BatchLogProcessor,
  BatchSpanProcessor,
  buildResource,
  OtlpExporter,
  parseKeyValueList,
  PeriodicMetricReader,
  type ExportStats,
  type Protocol,
  type Scope,
  type Signal,
} from './otlp.ts';
import { parentBased, alwaysOn, samplerFromName, tracer } from './trace.ts';

type Env = Record<string, string | undefined>;

export interface SignalConfig {
  url: string;
  protocol: Protocol;
  headers: Record<string, string>;
  timeoutMs: number;
  compression: 'gzip' | 'none';
}

export interface TelemetryOptions {
  env?: Env;
  /** Versie van Servry, voor service.version. */
  serviceVersion?: string;
  /** Andere fetch (voor tests). */
  fetch?: typeof fetch;
  /** Andere uitvoer voor logregels (voor tests). */
  write?: LogWriter;
}

export interface Telemetry {
  readonly traces: SignalConfig | null;
  readonly metrics: SignalConfig | null;
  readonly logs: SignalConfig | null;
  /** Waarschuwingen over de configuratie; staan ook in de log. */
  readonly warnings: string[];
  /** Stuurt de metrics van dit register periodiek via OTLP en voegt de eigen OTel-metrics toe aan /metrics. */
  attachMetrics(registry: MetricsRegistry): void;
  /** Eigen metrics: hoeveel er is geëxporteerd, mislukt en weggegooid. */
  collector(): MetricFamily[];
  /** Leesbare regels over wat er aan staat, voor bij het starten. */
  describe(): string[];
  forceFlush(): Promise<void>;
  /** Exporteert wat nog in de wachtrij staat en zet tracer en logger terug in de begintoestand. */
  shutdown(): Promise<void>;
}

const SIGNAL_ENV: Record<Signal, string> = { traces: 'TRACES', metrics: 'METRICS', logs: 'LOGS' };
const KNOWN_EXPORTERS: Record<Signal, string[]> = {
  traces: ['otlp', 'none'],
  logs: ['otlp', 'none'],
  // /metrics (Prometheus) bestaat altijd op de beheerpoort; 'prometheus' is daarom geldig maar verandert niets.
  metrics: ['otlp', 'prometheus', 'none'],
};

function num(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** URL zonder inloggegevens en querystring, voor in de log. */
function safe(url: string): string {
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    u.search = '';
    return u.toString();
  } catch {
    return '(ongeldige URL)';
  }
}

/** Instellingen van één signaal, of null als het uit staat. */
export function signalConfig(env: Env, signal: Signal, warnings: string[]): SignalConfig | null {
  const S = SIGNAL_ENV[signal];
  const exporterVar = env[`OTEL_${S}_EXPORTER`];
  const exporters = (exporterVar || 'otlp')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const e of exporters) {
    if (!KNOWN_EXPORTERS[signal].includes(e)) warnings.push(`OTEL_${S}_EXPORTER='${e}' wordt niet ondersteund (wel: ${KNOWN_EXPORTERS[signal].join(', ')}).`);
  }
  if (!exporters.includes('otlp')) return null;

  const specific = env[`OTEL_EXPORTER_OTLP_${S}_ENDPOINT`];
  const generic = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  let url: string;
  if (specific) url = specific; // per signaal: precies zoals opgegeven
  else if (generic) url = `${generic.replace(/\/+$/, '')}/v1/${signal}`;
  else if (exporterVar) url = `http://localhost:4318/v1/${signal}`; // expliciet otlp zonder endpoint: standaard uit de spec
  else return null; // niets ingesteld: uit, in plaats van eindeloos localhost proberen

  const protocol = (env[`OTEL_EXPORTER_OTLP_${S}_PROTOCOL`] || env.OTEL_EXPORTER_OTLP_PROTOCOL || 'http/protobuf').trim();
  if (protocol === 'grpc') {
    warnings.push(`OTLP via gRPC wordt niet ondersteund; ${signal} staan uit. Gebruik http/protobuf of http/json (OTLP/HTTP, meestal poort 4318).`);
    return null;
  }
  if (protocol !== 'http/protobuf' && protocol !== 'http/json') {
    warnings.push(`Onbekend OTLP-protocol '${protocol}'; ${signal} staan uit. Kies http/protobuf of http/json.`);
    return null;
  }
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
  } catch {
    warnings.push(`Ongeldig OTLP-endpoint voor ${signal} (${safe(url)}); ${signal} staan uit.`);
    return null;
  }
  const compression = (env[`OTEL_EXPORTER_OTLP_${S}_COMPRESSION`] || env.OTEL_EXPORTER_OTLP_COMPRESSION || 'none').trim();
  if (compression !== 'gzip' && compression !== 'none') warnings.push(`Onbekende OTLP-compressie '${compression}'; zonder compressie verder.`);
  return {
    url,
    protocol,
    headers: { ...parseKeyValueList(env.OTEL_EXPORTER_OTLP_HEADERS), ...parseKeyValueList(env[`OTEL_EXPORTER_OTLP_${S}_HEADERS`]) },
    timeoutMs: num(env[`OTEL_EXPORTER_OTLP_${S}_TIMEOUT`] ?? env.OTEL_EXPORTER_OTLP_TIMEOUT, 10_000),
    compression: compression === 'gzip' ? 'gzip' : 'none',
  };
}

function propagationFromEnv(env: Env, warnings: string[]): boolean {
  const list = (env.OTEL_PROPAGATORS || 'tracecontext,baggage')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const unsupported = list.filter((p) => !['tracecontext', 'baggage', 'none'].includes(p));
  if (unsupported.length) warnings.push(`OTEL_PROPAGATORS: ${unsupported.join(', ')} wordt niet ondersteund; alleen tracecontext (W3C).`);
  return list.includes('tracecontext');
}

function loggerFromEnv(env: Env, warnings: string[]): { format: LogFormat; level: LogLevel } {
  const defaultFormat: LogFormat = env.NODE_ENV === 'production' ? 'json' : 'text';
  let format = (env.SERVRY_LOG_FORMAT || defaultFormat).trim().toLowerCase() as LogFormat;
  if (format !== 'text' && format !== 'json') {
    warnings.push(`SERVRY_LOG_FORMAT='${format}' is onbekend; kies text of json.`);
    format = defaultFormat;
  }
  let level = (env.SERVRY_LOG_LEVEL || 'info').trim().toLowerCase() as LogLevel;
  if (!['debug', 'info', 'warn', 'error'].includes(level)) {
    warnings.push(`SERVRY_LOG_LEVEL='${level}' is onbekend; kies debug, info, warn of error.`);
    level = 'info';
  }
  return { format, level };
}

/**
 * Zet logging en OpenTelemetry op volgens de omgeving. Roep dit één keer aan bij het starten, vóór de
 * eerste logregel. Zonder OTEL_EXPORTER_OTLP_ENDPOINT (of een variant per signaal) wordt er niets
 * geëxporteerd, maar logt Servry wel en geeft het de traceparent van aanroepers door aan CloudEvents.
 */
export function setupTelemetry(opts: TelemetryOptions = {}): Telemetry {
  const env = opts.env ?? process.env;
  const serviceVersion = opts.serviceVersion ?? '0.0.0';
  const warnings: string[] = [];

  log.configure({ ...loggerFromEnv(env, warnings), ...(opts.write ? { write: opts.write } : {}) });

  const disabled = (env.OTEL_SDK_DISABLED ?? '').trim().toLowerCase() === 'true';
  const traces = disabled ? null : signalConfig(env, 'traces', warnings);
  const metrics = disabled ? null : signalConfig(env, 'metrics', warnings);
  const logs = disabled ? null : signalConfig(env, 'logs', warnings);

  const resource = buildResource(env, serviceVersion);
  const scope: Scope = { name: '@servry/core', version: serviceVersion };
  const startNs = BigInt(Math.round((Date.now() / 1000 - process.uptime()) * 1000)) * 1_000_000n;

  // Waarschuw hooguit eens per vijf minuten per signaal als de export mislukt (bijv. Collector onbereikbaar).
  const lastWarning: Partial<Record<Signal, number>> = {};
  const onFailure = (signal: Signal, cfg: SignalConfig) => (error: string) => {
    const now = Date.now();
    if (now - (lastWarning[signal] ?? 0) < 300_000) return;
    lastWarning[signal] = now;
    log.warn(`OTLP-export van ${signal} naar ${safe(cfg.url)} mislukt: ${error}`);
  };
  const exporter = (signal: Signal, cfg: SignalConfig, timeoutMs = cfg.timeoutMs) =>
    new OtlpExporter(signal, { url: cfg.url, protocol: cfg.protocol, headers: cfg.headers, timeoutMs, compression: cfg.compression, fetch: opts.fetch });

  let sampler = samplerFromName(env.OTEL_TRACES_SAMPLER, env.OTEL_TRACES_SAMPLER_ARG);
  if (!sampler) {
    warnings.push(`OTEL_TRACES_SAMPLER='${env.OTEL_TRACES_SAMPLER}' is onbekend; parentbased_always_on wordt gebruikt.`);
    sampler = parentBased(alwaysOn);
  }
  const stats: Partial<Record<Signal, ExportStats>> = {};

  const spanProcessor = traces
    ? new BatchSpanProcessor(
        exporter('traces', traces),
        resource,
        scope,
        {
          scheduledDelayMs: num(env.OTEL_BSP_SCHEDULE_DELAY, 5000),
          maxQueueSize: num(env.OTEL_BSP_MAX_QUEUE_SIZE, 2048),
          maxExportBatchSize: num(env.OTEL_BSP_MAX_EXPORT_BATCH_SIZE, 512),
        },
        onFailure('traces', traces),
      )
    : null;
  if (spanProcessor) stats.traces = spanProcessor.queue;
  tracer.reset();
  tracer.configure({ sampler, processors: spanProcessor ? [spanProcessor] : [], propagate: propagationFromEnv(env, warnings) });

  const logProcessor = logs
    ? new BatchLogProcessor(
        exporter('logs', logs),
        resource,
        scope,
        {
          scheduledDelayMs: num(env.OTEL_BLRP_SCHEDULE_DELAY, 1000),
          maxQueueSize: num(env.OTEL_BLRP_MAX_QUEUE_SIZE, 2048),
          maxExportBatchSize: num(env.OTEL_BLRP_MAX_EXPORT_BATCH_SIZE, 512),
        },
        onFailure('logs', logs),
      )
    : null;
  if (logProcessor) {
    stats.logs = logProcessor.queue;
    log.configure({ processors: [logProcessor] });
  }

  let reader: PeriodicMetricReader | null = null;
  let attached = false;

  const telemetry: Telemetry = {
    traces,
    metrics,
    logs,
    warnings,
    attachMetrics(registry) {
      if (attached) return;
      attached = true;
      registry.addCollector(() => telemetry.collector());
      if (!metrics) return;
      reader = new PeriodicMetricReader(
        exporter('metrics', metrics, num(env.OTEL_METRIC_EXPORT_TIMEOUT, 30_000)),
        resource,
        scope,
        () => registry.collect(),
        { intervalMs: num(env.OTEL_METRIC_EXPORT_INTERVAL, 60_000), startNs },
        onFailure('metrics', metrics),
      );
      stats.metrics = reader;
      reader.start();
    },
    collector() {
      const entries = Object.entries(stats) as Array<[Signal, ExportStats]>;
      if (!entries.length) return [];
      const family = (name: string, help: string, pick: (s: ExportStats) => number): MetricFamily => ({
        name,
        help,
        type: 'counter',
        samples: entries.map(([signal, s]) => ({ labels: { signal }, value: pick(s) })),
      });
      return [
        family('servry_otel_exported_total', 'Via OTLP geëxporteerde spans en logregels, en geslaagde metrics-exports', (s) => s.exported),
        family('servry_otel_export_failures_total', 'Spans en logregels (of metrics-exports) waarvan de OTLP-export mislukte', (s) => s.failed),
        family('servry_otel_dropped_total', 'Spans en logregels die wegvielen omdat de wachtrij vol was', (s) => s.dropped),
      ];
    },
    describe() {
      if (disabled) return ['OpenTelemetry staat uit (OTEL_SDK_DISABLED=true).'];
      const on = (['traces', 'metrics', 'logs'] as const).filter((s) => telemetry[s]);
      if (!on.length) return ['OpenTelemetry-export staat uit (zet OTEL_EXPORTER_OTLP_ENDPOINT om traces, metrics en logs te sturen).'];
      return on.map((s) => `OpenTelemetry ${s} via OTLP (${telemetry[s]!.protocol}) naar ${safe(telemetry[s]!.url)}`);
    },
    async forceFlush() {
      await Promise.all([tracer.forceFlush(), reader?.forceFlush(), log.forceFlush()]);
    },
    async shutdown() {
      await tracer.shutdown();
      await reader?.shutdown();
      await log.shutdown();
    },
  };

  for (const w of warnings) log.warn(w);
  return telemetry;
}
