// SPDX-License-Identifier: AGPL-3.0-or-later
// Tracing volgens OpenTelemetry en W3C Trace Context, zonder afhankelijkheden.
//
// De tracer houdt de actieve span bij met AsyncLocalStorage, zodat alles wat tijdens een verzoek gebeurt
// (records, hooks, CloudEvents, uitgaande HTTP-aanroepen) bij dezelfde trace hoort. Zonder exporter
// maakt de tracer niets op, maar geeft hij de context van de aanroeper wel door (zoals de OTel-API dat
// doet zonder SDK): een CloudEvent krijgt dan nog steeds de traceparent van het verzoek dat het veroorzaakte.

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export type AttributeValue = string | number | boolean | string[] | number[] | boolean[];
export type Attributes = Record<string, AttributeValue | null | undefined>;

export interface SpanContext {
  /** 32 hex-tekens. Leeg bij een ongeldige context. */
  traceId: string;
  /** 16 hex-tekens. */
  spanId: string;
  sampled: boolean;
  traceState?: string;
  /** De context komt van een andere dienst (uit een traceparent-header). */
  remote?: boolean;
}

export type SpanKind = 'internal' | 'server' | 'client' | 'producer' | 'consumer';
export type StatusCode = 'unset' | 'ok' | 'error';

export interface SpanEvent {
  name: string;
  timeNs: bigint;
  attributes: Attributes;
}

export interface SpanLink {
  context: SpanContext;
  attributes?: Attributes;
}

export const INVALID_CONTEXT: SpanContext = Object.freeze({ traceId: '', spanId: '', sampled: false });

const HEX32 = /^[0-9a-f]{32}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const ZERO32 = '0'.repeat(32);
const ZERO16 = '0'.repeat(16);

export const isValidContext = (c: SpanContext | undefined | null): c is SpanContext =>
  !!c && HEX32.test(c.traceId) && c.traceId !== ZERO32 && HEX16.test(c.spanId) && c.spanId !== ZERO16;

export const newTraceId = (): string => randomBytes(16).toString('hex');
export const newSpanId = (): string => randomBytes(8).toString('hex');

/**
 * Leest een W3C traceparent-header (https://www.w3.org/TR/trace-context/). Versie 00 moet precies 55 tekens
 * zijn; een latere versie mag extra velden hebben. Versie ff, hoofdletters en id's met alleen nullen zijn ongeldig.
 */
export function parseTraceparent(header: string | undefined | null, tracestate?: string | null): SpanContext | null {
  if (!header) return null;
  const v = header.trim();
  const m = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-.*)?$/.exec(v);
  if (!m) return null;
  const [, version, traceId, spanId, flags, rest] = m;
  if (version === 'ff') return null;
  if (version === '00' && (rest !== undefined || v.length !== 55)) return null;
  const ctx: SpanContext = { traceId, spanId, sampled: (parseInt(flags, 16) & 1) === 1, remote: true };
  if (!isValidContext(ctx)) return null;
  const state = tracestate?.trim();
  if (state && state.length <= 512) ctx.traceState = state;
  return ctx;
}

export function formatTraceparent(ctx: SpanContext | undefined | null): string | null {
  if (!isValidContext(ctx)) return null;
  return `00-${ctx.traceId}-${ctx.spanId}-${ctx.sampled ? '01' : '00'}`;
}

// Tijd in nanoseconden sinds 1970, met de precisie van hrtime en zonder afrondingsfouten van een Number.
const BASE_NS = BigInt(Date.now()) * 1_000_000n;
const BASE_HR = process.hrtime.bigint();
export const nowNs = (): bigint => BASE_NS + (process.hrtime.bigint() - BASE_HR);

// ---------------------------------------------------------------------------------------------------------
// Samplers

/** Beslist of een nieuwe span wordt opgenomen. parent is de context van de ouder (lokaal of van een andere dienst). */
export type Sampler = (traceId: string, parent: SpanContext | undefined) => boolean;

export const alwaysOn: Sampler = () => true;
export const alwaysOff: Sampler = () => false;

/** Neemt een vast deel van de traces op, deterministisch op de laatste 56 bits van de trace-id. */
export function traceIdRatio(ratio: number): Sampler {
  const r = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 1;
  if (r >= 1) return alwaysOn;
  if (r <= 0) return alwaysOff;
  const bound = BigInt(Math.floor(r * 2 ** 56));
  return (traceId) => BigInt(`0x${traceId.slice(-14)}`) < bound;
}

/** Volgt de beslissing van de ouder; alleen een nieuwe trace (zonder ouder) gaat naar de root-sampler. */
export function parentBased(root: Sampler): Sampler {
  return (traceId, parent) => (isValidContext(parent) ? parent.sampled : root(traceId, parent));
}

/** Sampler volgens OTEL_TRACES_SAMPLER en OTEL_TRACES_SAMPLER_ARG. Geeft null bij een onbekende naam. */
export function samplerFromName(name: string | undefined, arg: string | undefined): Sampler | null {
  const ratio = arg === undefined || arg === '' ? 1 : Number(arg);
  switch ((name || 'parentbased_always_on').trim()) {
    case 'always_on':
      return alwaysOn;
    case 'always_off':
      return alwaysOff;
    case 'traceidratio':
      return traceIdRatio(ratio);
    case 'parentbased_always_on':
      return parentBased(alwaysOn);
    case 'parentbased_always_off':
      return parentBased(alwaysOff);
    case 'parentbased_traceidratio':
      return parentBased(traceIdRatio(ratio));
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Spans

const MAX_EVENTS = 128;
const MAX_LINKS = 128;
const MAX_ATTRIBUTES = 128;

export class Span {
  readonly context: SpanContext;
  readonly kind: SpanKind;
  readonly parentSpanId: string | undefined;
  readonly startNs: bigint;
  /** Alleen een opgenomen span wordt geëxporteerd; een niet-opgenomen span draagt alleen de context. */
  readonly recording: boolean;
  name: string;
  endNs: bigint | undefined;
  attributes: Attributes = {};
  events: SpanEvent[] = [];
  links: SpanLink[];
  status: { code: StatusCode; message?: string } = { code: 'unset' };
  private onEnd: ((span: Span) => void) | null;

  constructor(init: {
    name: string;
    kind: SpanKind;
    context: SpanContext;
    parentSpanId?: string;
    recording: boolean;
    attributes?: Attributes;
    links?: SpanLink[];
    startNs?: bigint;
    onEnd?: (span: Span) => void;
  }) {
    this.name = init.name;
    this.kind = init.kind;
    this.context = init.context;
    this.parentSpanId = init.parentSpanId;
    this.recording = init.recording;
    this.startNs = init.startNs ?? nowNs();
    this.links = init.recording ? (init.links ?? []).filter((l) => isValidContext(l.context)).slice(0, MAX_LINKS) : [];
    this.onEnd = init.onEnd ?? null;
    if (init.attributes) this.setAttributes(init.attributes);
  }

  get ended(): boolean {
    return this.endNs !== undefined;
  }

  setAttribute(key: string, value: AttributeValue | null | undefined): this {
    if (!this.recording || this.ended || value === undefined || value === null) return this;
    if (!(key in this.attributes) && Object.keys(this.attributes).length >= MAX_ATTRIBUTES) return this;
    this.attributes[key] = value;
    return this;
  }

  setAttributes(attrs: Attributes): this {
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
    return this;
  }

  addEvent(name: string, attributes: Attributes = {}, timeNs: bigint = nowNs()): this {
    if (this.recording && !this.ended && this.events.length < MAX_EVENTS) this.events.push({ name, timeNs, attributes });
    return this;
  }

  /** Legt een fout vast als event 'exception' (OTel-semantiek) en zet de status op error. */
  recordException(err: unknown): this {
    const e = err instanceof Error ? err : new Error(String(err));
    this.addEvent('exception', { 'exception.type': e.name, 'exception.message': e.message, 'exception.stacktrace': e.stack });
    return this.setStatus('error', e.message);
  }

  setStatus(code: StatusCode, message?: string): this {
    if (!this.recording || this.ended) return this;
    // OK is definitief; daarna verandert de status niet meer.
    if (this.status.code === 'ok') return this;
    this.status = code === 'error' && message ? { code, message: message.slice(0, 500) } : { code };
    return this;
  }

  updateName(name: string): this {
    if (!this.ended) this.name = name;
    return this;
  }

  end(endNs: bigint = nowNs()): void {
    if (this.ended) return;
    this.endNs = endNs < this.startNs ? this.startNs : endNs;
    const cb = this.onEnd;
    this.onEnd = null;
    if (this.recording && cb) cb(this);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Tracer

export interface SpanProcessor {
  onEnd(span: Span): void;
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

export interface StartSpanOptions {
  kind?: SpanKind;
  attributes?: Attributes;
  /** Ouder van de span. Weggelaten: de actieve span. null: een nieuwe trace. */
  parent?: SpanContext | null;
  links?: SpanLink[];
  startNs?: bigint;
}

export class Tracer {
  private als = new AsyncLocalStorage<SpanContext>();
  private processors: SpanProcessor[] = [];
  private sampler: Sampler = parentBased(alwaysOn);
  /** traceparent lezen uit en meesturen met HTTP-verzoeken (OTEL_PROPAGATORS=tracecontext). */
  propagate = true;

  /** Er is minstens één exporter: spans worden opgenomen. */
  get enabled(): boolean {
    return this.processors.length > 0;
  }

  configure(opts: { sampler?: Sampler; processors?: SpanProcessor[]; propagate?: boolean }): void {
    if (opts.sampler) this.sampler = opts.sampler;
    if (opts.processors) this.processors = [...opts.processors];
    if (opts.propagate !== undefined) this.propagate = opts.propagate;
  }

  /** Terug naar de begintoestand: geen exporters, standaard-sampler, wel doorgeven. */
  reset(): void {
    this.processors = [];
    this.sampler = parentBased(alwaysOn);
    this.propagate = true;
  }

  /** Context van de actieve span, of undefined buiten een span. */
  active(): SpanContext | undefined {
    const c = this.als.getStore();
    return isValidContext(c) ? c : undefined;
  }

  startSpan(name: string, opts: StartSpanOptions = {}): Span {
    const parent = opts.parent === null ? undefined : (opts.parent ?? this.active());
    const kind = opts.kind ?? 'internal';
    const validParent = isValidContext(parent) ? parent : undefined;
    if (!this.enabled) {
      // Geen exporter: niets opnemen, wel de context van de ouder doorgeven.
      return new Span({ name, kind, context: validParent ? { ...validParent, remote: false } : INVALID_CONTEXT, recording: false });
    }
    const traceId = validParent?.traceId ?? newTraceId();
    const sampled = this.sampler(traceId, validParent);
    const context: SpanContext = { traceId, spanId: newSpanId(), sampled, ...(validParent?.traceState ? { traceState: validParent.traceState } : {}) };
    return new Span({
      name,
      kind,
      context,
      parentSpanId: validParent?.spanId,
      recording: sampled,
      attributes: opts.attributes,
      links: opts.links,
      startNs: opts.startNs,
      onEnd: (s) => {
        for (const p of this.processors) {
          try {
            p.onEnd(s);
          } catch {
            // Een kapotte exporter mag het verzoek niet breken.
          }
        }
      },
    });
  }

  /** Voert fn uit met span als actieve span. */
  withSpan<T>(span: Span, fn: () => T): T {
    return this.als.run(span.context, fn);
  }

  /** Start een span, voert fn ermee uit als actieve span en sluit hem af, ook bij een fout. */
  async inSpan<T>(name: string, opts: StartSpanOptions, fn: (span: Span) => Promise<T> | T): Promise<T> {
    const span = this.startSpan(name, opts);
    try {
      return await this.withSpan(span, () => fn(span));
    } catch (err) {
      span.recordException(err);
      throw err;
    } finally {
      span.end();
    }
  }

  /** Huidige context als traceparent (en tracestate), voor bijv. de CloudEvents-tracingextensie. */
  current(): { traceparent: string; tracestate?: string } | null {
    const c = this.active();
    const tp = formatTraceparent(c);
    if (!tp) return null;
    return c?.traceState ? { traceparent: tp, tracestate: c.traceState } : { traceparent: tp };
  }

  /** Zet traceparent en tracestate in een headers-object. */
  inject(headers: Record<string, string>, ctx: SpanContext | undefined = this.active()): Record<string, string> {
    if (!this.propagate) return headers;
    const tp = formatTraceparent(ctx);
    if (tp) {
      headers.traceparent = tp;
      if (ctx?.traceState) headers.tracestate = ctx.traceState;
    }
    return headers;
  }

  /** Leest de context van de aanroeper uit binnenkomende headers. */
  extract(headers: IncomingHttpHeaders): SpanContext | undefined {
    if (!this.propagate) return undefined;
    const tp = headers.traceparent;
    const ts = headers.tracestate;
    return parseTraceparent(Array.isArray(tp) ? tp[0] : tp, Array.isArray(ts) ? ts.join(',') : ts) ?? undefined;
  }

  async forceFlush(): Promise<void> {
    await Promise.all(this.processors.map((p) => p.forceFlush().catch(() => undefined)));
  }

  async shutdown(): Promise<void> {
    await Promise.all(this.processors.map((p) => p.shutdown().catch(() => undefined)));
    this.reset();
  }
}

/** De tracer van dit proces, net als de globale TracerProvider van OpenTelemetry. */
export const tracer = new Tracer();

const redactUrl = (u: URL): string => {
  const c = new URL(u.toString());
  c.username = '';
  c.password = '';
  c.search = '';
  c.hash = '';
  return c.toString();
};

/**
 * fetch met een CLIENT-span volgens de HTTP-semantiek van OpenTelemetry. Stuurt de traceparent mee, zodat
 * de ontvanger (Knative, Kafka Bridge, een CRM) dezelfde trace kan voortzetten. De URL in de span bevat
 * geen inloggegevens en geen querystring.
 */
export async function tracedFetch(
  f: typeof fetch,
  url: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
  attributes: Attributes = {},
): Promise<Response> {
  const u = new URL(url);
  const method = (init.method ?? 'GET').toUpperCase();
  const span = tracer.startSpan(method, {
    kind: 'client',
    attributes: {
      'http.request.method': method,
      'server.address': u.hostname,
      'server.port': Number(u.port || (u.protocol === 'https:' ? 443 : 80)),
      'url.full': redactUrl(u),
      ...attributes,
    },
  });
  const headers = tracer.inject({ ...(init.headers ?? {}) }, span.context);
  try {
    const res = await tracer.withSpan(span, () => f(url, { ...init, headers }));
    span.setAttribute('http.response.status_code', res.status);
    if (res.status >= 400) {
      span.setAttribute('error.type', String(res.status));
      span.setStatus('error');
    }
    return res;
  } catch (err) {
    span.setAttribute('error.type', err instanceof Error ? err.name : 'Error');
    span.recordException(err);
    throw err;
  } finally {
    span.end();
  }
}
