// SPDX-License-Identifier: AGPL-3.0-or-later
// Sets up OpenTelemetry with the standard OTEL_* environment variables from the OTel specification, so
// Servry fits without extra configuration in an environment with an OpenTelemetry Collector or the
// OpenTelemetry Operator (which sets these variables in the pod).
//
// Supported: OTLP over HTTP (http/protobuf and http/json) for traces, metrics and logs; W3C Trace Context;
// the standard samplers. Not supported: OTLP over gRPC and baggage propagation.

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
  /** Version of Servry, for service.version. */
  serviceVersion?: string;
  /** Alternative fetch (for tests). */
  fetch?: typeof fetch;
  /** Alternative output for log lines (for tests). */
  write?: LogWriter;
}

export interface Telemetry {
  readonly traces: SignalConfig | null;
  readonly metrics: SignalConfig | null;
  readonly logs: SignalConfig | null;
  /** Warnings about the configuration; they are also in the log. */
  readonly warnings: string[];
  /** Sends the metrics of this registry periodically through OTLP and adds the OTel metrics of its own to /metrics. */
  attachMetrics(registry: MetricsRegistry): void;
  /** Own metrics: how much was exported, failed and dropped. */
  collector(): MetricFamily[];
  /** Readable lines about what is enabled, for startup. */
  describe(): string[];
  forceFlush(): Promise<void>;
  /** Exports what is still queued and resets tracer and logger to their initial state. */
  shutdown(): Promise<void>;
}

const SIGNAL_ENV: Record<Signal, string> = { traces: 'TRACES', metrics: 'METRICS', logs: 'LOGS' };
const KNOWN_EXPORTERS: Record<Signal, string[]> = {
  traces: ['otlp', 'none'],
  logs: ['otlp', 'none'],
  // /metrics (Prometheus) always exists on the operations port; 'prometheus' is therefore valid but changes nothing.
  metrics: ['otlp', 'prometheus', 'none'],
};

function num(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** URL without credentials and query string, for the log. */
function safe(url: string): string {
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    u.search = '';
    return u.toString();
  } catch {
    return '(invalid URL)';
  }
}

/** Settings of one signal, or null if it is off. */
export function signalConfig(env: Env, signal: Signal, warnings: string[]): SignalConfig | null {
  const S = SIGNAL_ENV[signal];
  const exporterVar = env[`OTEL_${S}_EXPORTER`];
  const exporters = (exporterVar || 'otlp')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const e of exporters) {
    if (!KNOWN_EXPORTERS[signal].includes(e)) warnings.push(`OTEL_${S}_EXPORTER='${e}' is not supported (supported: ${KNOWN_EXPORTERS[signal].join(', ')}).`);
  }
  if (!exporters.includes('otlp')) return null;

  const specific = env[`OTEL_EXPORTER_OTLP_${S}_ENDPOINT`];
  const generic = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  let url: string;
  if (specific) url = specific; // per signal: exactly as given
  else if (generic) url = `${generic.replace(/\/+$/, '')}/v1/${signal}`;
  else if (exporterVar) url = `http://localhost:4318/v1/${signal}`; // explicit otlp without an endpoint: the default from the spec
  else return null; // nothing set: off, instead of trying localhost forever

  const protocol = (env[`OTEL_EXPORTER_OTLP_${S}_PROTOCOL`] || env.OTEL_EXPORTER_OTLP_PROTOCOL || 'http/protobuf').trim();
  if (protocol === 'grpc') {
    warnings.push(`OTLP over gRPC is not supported; ${signal} are off. Use http/protobuf or http/json (OTLP/HTTP, usually port 4318).`);
    return null;
  }
  if (protocol !== 'http/protobuf' && protocol !== 'http/json') {
    warnings.push(`Unknown OTLP protocol '${protocol}'; ${signal} are off. Choose http/protobuf or http/json.`);
    return null;
  }
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
  } catch {
    warnings.push(`Invalid OTLP endpoint for ${signal} (${safe(url)}); ${signal} are off.`);
    return null;
  }
  const compression = (env[`OTEL_EXPORTER_OTLP_${S}_COMPRESSION`] || env.OTEL_EXPORTER_OTLP_COMPRESSION || 'none').trim();
  if (compression !== 'gzip' && compression !== 'none') warnings.push(`Unknown OTLP compression '${compression}'; continuing without compression.`);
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
  if (unsupported.length) warnings.push(`OTEL_PROPAGATORS: ${unsupported.join(', ')} is not supported; only tracecontext (W3C).`);
  return list.includes('tracecontext');
}

function loggerFromEnv(env: Env, warnings: string[]): { format: LogFormat; level: LogLevel } {
  const defaultFormat: LogFormat = env.NODE_ENV === 'production' ? 'json' : 'text';
  let format = (env.SERVRY_LOG_FORMAT || defaultFormat).trim().toLowerCase() as LogFormat;
  if (format !== 'text' && format !== 'json') {
    warnings.push(`SERVRY_LOG_FORMAT='${format}' is unknown; choose text or json.`);
    format = defaultFormat;
  }
  let level = (env.SERVRY_LOG_LEVEL || 'info').trim().toLowerCase() as LogLevel;
  if (!['debug', 'info', 'warn', 'error'].includes(level)) {
    warnings.push(`SERVRY_LOG_LEVEL='${level}' is unknown; choose debug, info, warn or error.`);
    level = 'info';
  }
  return { format, level };
}

/**
 * Sets up logging and OpenTelemetry from the environment. Call this once at startup, before the
 * first log line. Without OTEL_EXPORTER_OTLP_ENDPOINT (or a per-signal variant) nothing is
 * exported, but Servry still logs and passes the callers' traceparent on to CloudEvents.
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

  // Warn at most once per five minutes per signal when the export fails (e.g. Collector unreachable).
  const lastWarning: Partial<Record<Signal, number>> = {};
  const onFailure = (signal: Signal, cfg: SignalConfig) => (error: string) => {
    const now = Date.now();
    if (now - (lastWarning[signal] ?? 0) < 300_000) return;
    lastWarning[signal] = now;
    log.warn(`OTLP export of ${signal} to ${safe(cfg.url)} failed: ${error}`);
  };
  const exporter = (signal: Signal, cfg: SignalConfig, timeoutMs = cfg.timeoutMs) =>
    new OtlpExporter(signal, { url: cfg.url, protocol: cfg.protocol, headers: cfg.headers, timeoutMs, compression: cfg.compression, fetch: opts.fetch });

  let sampler = samplerFromName(env.OTEL_TRACES_SAMPLER, env.OTEL_TRACES_SAMPLER_ARG);
  if (!sampler) {
    warnings.push(`OTEL_TRACES_SAMPLER='${env.OTEL_TRACES_SAMPLER}' is unknown; using parentbased_always_on.`);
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
        family('servry_otel_exported_total', 'Spans and log records exported over OTLP, and successful metrics exports', (s) => s.exported),
        family('servry_otel_export_failures_total', 'Spans and log records (or metrics exports) whose OTLP export failed', (s) => s.failed),
        family('servry_otel_dropped_total', 'Spans and log records dropped because the queue was full', (s) => s.dropped),
      ];
    },
    describe() {
      if (disabled) return ['OpenTelemetry is off (OTEL_SDK_DISABLED=true).'];
      const on = (['traces', 'metrics', 'logs'] as const).filter((s) => telemetry[s]);
      if (!on.length) return ['OpenTelemetry export is off (set OTEL_EXPORTER_OTLP_ENDPOINT to send traces, metrics and logs).'];
      return on.map((s) => `OpenTelemetry ${s} via OTLP (${telemetry[s]!.protocol}) to ${safe(telemetry[s]!.url)}`);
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
