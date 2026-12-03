// SPDX-License-Identifier: AGPL-3.0-or-later
// Logging voor Servry: leesbare tekst bij ontwikkelen, JSON-regels in een container.
//
// JSON-regels (één object per regel op stdout/stderr) leest elke cloud native logverzamelaar zonder extra
// configuratie: Fluent Bit, Vector, Promtail/Alloy (Loki) en de filelog-receiver van de OpenTelemetry Collector.
// Elke regel binnen een verzoek krijgt trace_id en span_id, zodat je van een logregel naar de trace kunt.
// Met een OTLP-endpoint gaan dezelfde regels ook als OTLP-logs naar de Collector.

import { nowNs, tracer, type Attributes } from './trace.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFormat = 'text' | 'json';

/** SeverityNumber uit het OpenTelemetry-logdatamodel (DEBUG=5, INFO=9, WARN=13, ERROR=17). */
export const SEVERITY: Record<LogLevel, number> = { debug: 5, info: 9, warn: 13, error: 17 };

export interface LogRecord {
  timeNs: bigint;
  level: LogLevel;
  message: string;
  attributes: Attributes;
  traceId?: string;
  spanId?: string;
  sampled?: boolean;
}

export interface LogProcessor {
  onEmit(record: LogRecord): void;
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

export type LogWriter = (line: string, level: LogLevel) => void;

const defaultWriter: LogWriter = (line, level) => {
  if (level === 'warn' || level === 'error') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
};

/** Zet een Error-attribuut om naar de OTel-attributen exception.type, exception.message en exception.stacktrace. */
function normalize(attrs: Record<string, unknown> | undefined): Attributes {
  const out: Attributes = {};
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null) continue;
    if (v instanceof Error) {
      out['exception.type'] = v.name;
      out['exception.message'] = v.message;
      if (v.stack) out['exception.stacktrace'] = v.stack;
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    } else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
      out[k] = v as string[];
    } else {
      out[k] = JSON.stringify(v);
    }
  }
  return out;
}

export class Logger {
  format: LogFormat = 'text';
  level: LogLevel = 'info';
  private processors: LogProcessor[] = [];
  private write: LogWriter = defaultWriter;

  configure(opts: { format?: LogFormat; level?: LogLevel; processors?: LogProcessor[]; write?: LogWriter }): void {
    if (opts.format) this.format = opts.format;
    if (opts.level) this.level = opts.level;
    if (opts.processors) this.processors = [...opts.processors];
    if (opts.write) this.write = opts.write;
  }

  reset(): void {
    this.format = 'text';
    this.level = 'info';
    this.processors = [];
    this.write = defaultWriter;
  }

  enabled(level: LogLevel): boolean {
    return SEVERITY[level] >= SEVERITY[this.level];
  }

  debug(message: string, attrs?: Record<string, unknown>): void {
    this.emit('debug', message, attrs);
  }

  info(message: string, attrs?: Record<string, unknown>): void {
    this.emit('info', message, attrs);
  }

  warn(message: string, attrs?: Record<string, unknown>): void {
    this.emit('warn', message, attrs);
  }

  error(message: string, attrs?: Record<string, unknown>): void {
    this.emit('error', message, attrs);
  }

  private emit(level: LogLevel, message: string, attrs?: Record<string, unknown>): void {
    if (!this.enabled(level)) return;
    const ctx = tracer.active();
    const record: LogRecord = {
      timeNs: nowNs(),
      level,
      message,
      attributes: normalize(attrs),
      ...(ctx ? { traceId: ctx.traceId, spanId: ctx.spanId, sampled: ctx.sampled } : {}),
    };
    try {
      this.write(this.render(record), level);
    } catch {
      // Een volle of gesloten stdout mag Servry niet laten vallen.
    }
    for (const p of this.processors) {
      try {
        p.onEmit(record);
      } catch {
        // idem voor een kapotte exporter
      }
    }
  }

  render(r: LogRecord): string {
    if (this.format === 'json') {
      const line: Record<string, unknown> = {
        time: new Date(Number(r.timeNs / 1_000_000n)).toISOString(),
        level: r.level.toUpperCase(),
        msg: r.message,
      };
      if (r.traceId) {
        line.trace_id = r.traceId;
        line.span_id = r.spanId;
      }
      for (const [k, v] of Object.entries(r.attributes)) if (!(k in line)) line[k] = v;
      return JSON.stringify(line);
    }
    // Tekst: zoals console.log, met een stacktrace als die er is.
    const extra = Object.entries(r.attributes).filter(([k]) => !k.startsWith('exception.'));
    let line = r.message + (extra.length ? ` ${extra.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')}` : '');
    const stack = r.attributes['exception.stacktrace'] ?? r.attributes['exception.message'];
    if (stack) line += `\n${String(stack)}`;
    return line;
  }

  async forceFlush(): Promise<void> {
    await Promise.all(this.processors.map((p) => p.forceFlush().catch(() => undefined)));
  }

  async shutdown(): Promise<void> {
    await Promise.all(this.processors.map((p) => p.shutdown().catch(() => undefined)));
    this.reset();
  }
}

/** De logger van dit proces. */
export const log = new Logger();
