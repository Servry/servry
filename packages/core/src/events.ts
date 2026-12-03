// SPDX-License-Identifier: AGPL-3.0-or-later
// Gebeurtenissen als CloudEvents 1.0 (CNCF-standaard) via een transactionele outbox.
//
// Elke wijziging van een record schrijft in dezelfde databasetransactie een gebeurtenis in "_outbox".
// Een aparte dispatcher levert die af bij één afnemer: een HTTP-endpoint (Knative Eventing, Argo Events,
// Dapr, een eigen dienst) of Kafka via de Strimzi Kafka Bridge. Zo gaat er geen gebeurtenis verloren als
// de afnemer even niet bereikbaar is, en wordt er nooit een gebeurtenis verstuurd voor een wijziging die
// is teruggedraaid. Verspreiden naar meerdere afnemers is de taak van de broker, niet van Servry.
//
// Tracing: elk event krijgt de CloudEvents Distributed Tracing-extensie (traceparent/tracestate) van het
// verzoek dat het veroorzaakte. Het afleveren zelf is een PRODUCER-span met links naar die traces.

import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Platform } from './platform.ts';
import type { Row } from './schema.ts';
import type { MetricFamily } from './metrics.ts';
import { ValidationError } from './errors.ts';
import { parseTraceparent, tracedFetch, tracer, type SpanLink } from './otel/trace.ts';
import { log } from './otel/log.ts';

export interface CloudEvent {
  specversion: '1.0';
  id: string;
  source: string;
  type: string;
  subject?: string;
  time?: string;
  datacontenttype?: string;
  data?: unknown;
  [extension: string]: unknown;
}

/** Voorvoegsel van alle gebeurtenistypen, in omgekeerde-domeinnotatie zoals CloudEvents aanbeveelt. */
export const EVENT_TYPE_PREFIX = 'io.servry';

export interface EventsOptions {
  /** Gebeurtenissen vastleggen in de outbox. Zet dit alleen aan als er ook een afnemer is. */
  enabled?: boolean;
  /** CloudEvents-attribuut 'source' van deze installatie, bijv. 'urn:servry:productie'. */
  source?: string;
}

export interface OutboxStats {
  pending: number;
  dead: number;
  delivered: number;
  oldestPendingAt: string | null;
}

const TYPE = /^[a-z0-9][a-z0-9._-]*$/;

export class EventBus {
  readonly enabled: boolean;
  readonly source: string;
  private p: Platform;
  private suppressed = 0;

  constructor(p: Platform, opts: EventsOptions = {}) {
    this.p = p;
    this.enabled = !!opts.enabled;
    this.source = opts.source ?? 'urn:servry:default';
  }

  migrate(): void {
    this.p.store.exec(
      `CREATE TABLE IF NOT EXISTS "_outbox" ("seq" INTEGER PRIMARY KEY AUTOINCREMENT, "event_id" TEXT NOT NULL, ` +
        `"type" TEXT NOT NULL, "subject" TEXT, "payload" TEXT NOT NULL, "created_at" TEXT NOT NULL, ` +
        `"attempts" INTEGER NOT NULL DEFAULT 0, "next_attempt_at" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending', ` +
        `"delivered_at" TEXT, "last_error" TEXT)`,
    );
    this.p.store.exec(`CREATE INDEX IF NOT EXISTS "ix__outbox_status" ON "_outbox" ("status", "seq")`);
  }

  /** Voert fn uit zonder gebeurtenissen vast te leggen (bijv. bij het laden van voorbeelddata). */
  withoutEvents<T>(fn: () => T): T {
    this.suppressed++;
    try {
      return fn();
    } finally {
      this.suppressed--;
    }
  }

  /**
   * Legt een gebeurtenis vast in de outbox. Roep dit aan binnen de transactie van de wijziging (bijv. in een
   * hook), dan wordt de gebeurtenis alleen verstuurd als de wijziging ook echt is opgeslagen.
   */
  emit(e: { type: string; subject?: string; data?: unknown; time?: string }): string | null {
    if (!this.enabled || this.suppressed) return null;
    if (!TYPE.test(e.type)) throw new Error(`Ongeldig gebeurtenistype '${e.type}'`);
    const now = this.p.now().toISOString();
    const event: CloudEvent = {
      specversion: '1.0',
      id: randomUUID(),
      source: this.source,
      type: e.type,
      ...(e.subject ? { subject: e.subject } : {}),
      time: e.time ?? now,
      datacontenttype: 'application/json',
      data: e.data ?? {},
      // CloudEvents Distributed Tracing-extensie: de trace waarin dit event ontstond.
      ...(tracer.current() ?? {}),
    };
    this.p.store.run(
      `INSERT INTO "_outbox" ("event_id", "type", "subject", "payload", "created_at", "next_attempt_at") VALUES (?, ?, ?, ?, ?, ?)`,
      [event.id, event.type, event.subject ?? null, JSON.stringify(event), now, now],
    );
    return event.id;
  }

  /** Standaardgebeurtenis bij aanmaken, wijzigen of verwijderen van een record. Geheime velden gaan nooit mee. */
  recordChanged(
    table: string,
    action: 'created' | 'updated' | 'deleted',
    row: Row,
    actor: string,
    changes?: Record<string, { from: unknown; to: unknown }>,
  ): void {
    if (!this.enabled || this.suppressed) return;
    const def = this.p.schema.get(table);
    if (def.events === false) return;
    const record: Row = {};
    for (const f of def.fields) if (!f.secret) record[f.name] = row[f.name] ?? null;
    this.emit({
      type: `${EVENT_TYPE_PREFIX}.${table}.${action}`,
      subject: `${table}/${row.id}`,
      data: { table, id: row.id, actor, record, ...(changes ? { changes } : {}) },
    });
  }

  stats(): OutboxStats {
    const counts = this.p.store.all(`SELECT "status", COUNT(*) AS n FROM "_outbox" GROUP BY "status"`);
    const n = (s: string) => Number(counts.find((r) => r.status === s)?.n ?? 0);
    const oldest = this.p.store.get(`SELECT MIN("created_at") AS at FROM "_outbox" WHERE "status" = 'pending'`);
    return { pending: n('pending'), dead: n('dead'), delivered: n('delivered'), oldestPendingAt: (oldest?.at as string | null) ?? null };
  }

  metrics(): MetricFamily[] {
    if (!this.enabled) return [];
    const s = this.stats();
    const lag = s.oldestPendingAt ? Math.max(0, (this.p.now().getTime() - Date.parse(s.oldestPendingAt)) / 1000) : 0;
    return [
      {
        name: 'servry_outbox_events',
        help: 'Gebeurtenissen in de outbox per status (pending = wacht op aflevering, dead = opgegeven)',
        type: 'gauge',
        samples: [
          { labels: { status: 'pending' }, value: s.pending },
          { labels: { status: 'dead' }, value: s.dead },
        ],
      },
      { name: 'servry_outbox_oldest_pending_age_seconds', help: 'Leeftijd van de oudste niet-afgeleverde gebeurtenis', type: 'gauge', samples: [{ value: lag }] },
    ];
  }
}

// ---------------------------------------------------------------------------------------------------------
// Afnemers

export interface SendResult {
  /** Aantal gebeurtenissen vooraan in de lijst dat is afgeleverd. */
  delivered: number;
  error?: string;
}

export interface EventSink {
  readonly kind: string;
  readonly target: string;
  /** Naam van de bestemming voor tracing: het Kafka-topic, of de host van het HTTP-endpoint. */
  readonly destination?: string;
  send(events: CloudEvent[]): Promise<SendResult>;
}

export interface SinkOptions {
  /** Optioneel token; wordt meegestuurd als 'Authorization: Bearer …'. */
  token?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function checkUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Ongeldige URL voor de afnemer: '${url}'`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('De afnemer moet een http- of https-URL zijn');
  return u;
}

const authHeader = (token?: string): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

/**
 * HTTP-afnemer volgens de CloudEvents HTTP-binding (structured mode). Werkt met o.a. een Knative Broker,
 * een Argo Events webhook-EventSource en de pub/sub-API van Dapr. Eén gebeurtenis per verzoek, op volgorde.
 */
export function httpSink(url: string, opts: SinkOptions = {}): EventSink {
  const u = checkUrl(url);
  const target = u.toString();
  const f = opts.fetch ?? fetch;
  return {
    kind: 'http',
    target,
    destination: u.host,
    async send(events) {
      let delivered = 0;
      for (const e of events) {
        try {
          const res = await tracedFetch(f, target, {
            method: 'POST',
            headers: { 'content-type': 'application/cloudevents+json; charset=utf-8', ...authHeader(opts.token) },
            body: JSON.stringify(e),
            redirect: 'error',
            signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
          });
          await res.arrayBuffer().catch(() => undefined);
          if (!res.ok) return { delivered, error: `HTTP ${res.status}` };
        } catch (err) {
          return { delivered, error: err instanceof Error ? err.message : String(err) };
        }
        delivered++;
      }
      return { delivered };
    },
  };
}

/**
 * Kafka via de Strimzi Kafka Bridge (HTTP). Volgens de CloudEvents Kafka-binding (structured mode): de waarde
 * is de volledige gebeurtenis en de header content-type is application/cloudevents+json. De sleutel is het
 * subject (bijv. 'case/123'), zodat alle gebeurtenissen van één record in dezelfde partitie en op volgorde staan.
 */
export function kafkaBridgeSink(baseUrl: string, topic: string, opts: SinkOptions = {}): EventSink {
  checkUrl(baseUrl);
  if (!/^[a-zA-Z0-9._-]{1,249}$/.test(topic)) throw new Error(`Ongeldige Kafka-topicnaam '${topic}'`);
  const target = `${baseUrl.replace(/\/+$/, '')}/topics/${topic}`;
  const f = opts.fetch ?? fetch;
  const contentType = Buffer.from('application/cloudevents+json; charset=UTF-8').toString('base64');
  return {
    kind: 'kafka-bridge',
    target,
    destination: topic,
    async send(events) {
      let res: Response;
      try {
        res = await tracedFetch(f, target, {
          method: 'POST',
          headers: { 'content-type': 'application/vnd.kafka.json.v2+json', ...authHeader(opts.token) },
          body: JSON.stringify({
            records: events.map((e) => ({ key: e.subject ?? e.id, value: e, headers: [{ key: 'content-type', value: contentType }] })),
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        });
      } catch (err) {
        return { delivered: 0, error: err instanceof Error ? err.message : String(err) };
      }
      const body = (await res.json().catch(() => null)) as { offsets?: Array<{ error_code?: number; message?: string }> } | null;
      if (!res.ok) return { delivered: 0, error: `HTTP ${res.status}` };
      const offsets = body?.offsets ?? [];
      let delivered = 0;
      for (const o of offsets) {
        if (o.error_code !== undefined) return { delivered, error: `Kafka-fout ${o.error_code}: ${o.message ?? ''}`.trim() };
        delivered++;
      }
      if (delivered < events.length) return { delivered, error: 'Kafka Bridge bevestigde niet alle gebeurtenissen' };
      return { delivered };
    },
  };
}

/**
 * Afnemer uit omgevingsvariabelen:
 *   SERVRY_EVENTS_SINK   URL van de afnemer (zonder deze variabele staan gebeurtenissen uit)
 *   SERVRY_EVENTS_KIND   http (standaard) of kafka-bridge
 *   SERVRY_EVENTS_TOPIC  Kafka-topic bij kafka-bridge (standaard servry.events)
 *   SERVRY_EVENTS_TOKEN  optioneel bearer-token
 */
export function sinkFromEnv(env: Record<string, string | undefined> = process.env, f?: typeof fetch): EventSink | null {
  const url = env.SERVRY_EVENTS_SINK;
  if (!url) return null;
  const opts: SinkOptions = { token: env.SERVRY_EVENTS_TOKEN || undefined, fetch: f };
  const kind = env.SERVRY_EVENTS_KIND || 'http';
  if (kind === 'http') return httpSink(url, opts);
  if (kind === 'kafka-bridge') return kafkaBridgeSink(url, env.SERVRY_EVENTS_TOPIC || 'servry.events', opts);
  throw new Error(`Onbekende SERVRY_EVENTS_KIND '${kind}'; kies http of kafka-bridge`);
}

// ---------------------------------------------------------------------------------------------------------
// Dispatcher

export interface DispatcherOptions {
  batchSize?: number;
  /** Na zoveel mislukte pogingen wordt een gebeurtenis opgegeven (status 'dead'), zodat de rest doorgaat. */
  maxAttempts?: number;
  intervalMs?: number;
  /** Afgeleverde gebeurtenissen worden na zoveel dagen opgeruimd. */
  retentionDays?: number;
}

export interface FlushResult {
  delivered: number;
  failed: number;
  dead: number;
}

/** Wachttijd na de n-de mislukte poging: 1, 2, 4, ... seconden, hooguit 5 minuten. */
export const backoffMs = (attempts: number): number => Math.min(1000 * 2 ** Math.max(0, attempts - 1), 300_000);

export class EventDispatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<FlushResult> | null = null;
  private lastCleanup = 0;
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private p: Platform;
  private opts: DispatcherOptions;
  readonly sink: EventSink;

  constructor(p: Platform, sink: EventSink, opts: DispatcherOptions = {}) {
    this.p = p;
    this.sink = sink;
    this.opts = opts;
    if (!p.events.enabled) throw new Error('Zet gebeurtenissen aan (events.enabled) voordat je een dispatcher start');
    this.batchSize = Math.max(1, Math.min(opts.batchSize ?? 100, 500));
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 20);
    const labels = ['sink'];
    p.metrics.counter('servry_events_delivered_total', 'Afgeleverde gebeurtenissen', labels);
    p.metrics.counter('servry_events_delivery_failures_total', 'Mislukte afleverpogingen', labels);
    p.metrics.counter('servry_events_dead_total', 'Opgegeven gebeurtenissen (te vaak mislukt)', labels);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush().catch((err) => log.error('Afleveren van gebeurtenissen faalde', { error: err })), this.opts.intervalMs ?? 1000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
  }

  /** Levert alle gebeurtenissen af die aan de beurt zijn. Gelijktijdige aanroepen wachten op dezelfde ronde. */
  flush(): Promise<FlushResult> {
    if (!this.running) this.running = this.deliver().finally(() => (this.running = null));
    return this.running;
  }

  private async deliver(): Promise<FlushResult> {
    const result: FlushResult = { delivered: 0, failed: 0, dead: 0 };
    const sinkLabel = { sink: this.sink.kind };
    const store = this.p.store;
    for (;;) {
      const now = this.p.now();
      const stamp = now.toISOString();
      const batch = store.all(
        `SELECT "seq", "event_id", "payload", "attempts", "next_attempt_at" FROM "_outbox" WHERE "status" = 'pending' ORDER BY "seq" LIMIT ?`,
        [this.batchSize],
      );
      // Op volgorde afleveren: wacht de oudste op een nieuwe poging, dan wacht de rest ook.
      const due = [];
      for (const r of batch) {
        if (String(r.next_attempt_at) > stamp) break;
        due.push(r);
      }
      if (!due.length) break;

      const sent = await this.send(due.map((r) => JSON.parse(String(r.payload)) as CloudEvent));
      const ok = due.slice(0, Math.min(sent.delivered, due.length));
      if (ok.length) {
        store.run(
          `UPDATE "_outbox" SET "status" = 'delivered', "delivered_at" = ?, "last_error" = NULL WHERE "seq" IN (${ok.map(() => '?').join(', ')})`,
          [stamp, ...ok.map((r) => Number(r.seq))],
        );
        result.delivered += ok.length;
        this.p.metrics.counter('servry_events_delivered_total', '', ['sink']).inc(sinkLabel, ok.length);
      }
      if (ok.length === due.length) {
        if (due.length < batch.length || batch.length < this.batchSize) break;
        continue;
      }

      const head = due[ok.length];
      const attempts = Number(head.attempts) + 1;
      const error = (sent.error ?? 'Onbekende fout').slice(0, 500);
      this.p.metrics.counter('servry_events_delivery_failures_total', '', ['sink']).inc(sinkLabel);
      if (attempts >= this.maxAttempts) {
        store.run(`UPDATE "_outbox" SET "status" = 'dead', "attempts" = ?, "last_error" = ? WHERE "seq" = ?`, [attempts, error, Number(head.seq)]);
        this.p.metrics.counter('servry_events_dead_total', '', ['sink']).inc(sinkLabel);
        log.error(`Gebeurtenis ${head.event_id} opgegeven na ${attempts} pogingen: ${error}`, { 'cloudevents.event_id': String(head.event_id) });
        result.dead++;
        continue;
      }
      store.run(`UPDATE "_outbox" SET "attempts" = ?, "next_attempt_at" = ?, "last_error" = ? WHERE "seq" = ?`, [
        attempts,
        new Date(now.getTime() + backoffMs(attempts)).toISOString(),
        error,
        Number(head.seq),
      ]);
      result.failed++;
      break;
    }
    this.cleanup();
    return result;
  }

  /**
   * Levert een batch af in een PRODUCER-span (OTel-messagingsemantiek). De span begint een eigen trace en
   * linkt naar de trace van elk event, zodat je vanuit het verzoek dat het event veroorzaakte de aflevering vindt.
   */
  private send(events: CloudEvent[]): Promise<SendResult> {
    const destination = this.sink.destination ?? this.sink.kind;
    const links: SpanLink[] = [];
    for (const e of events) {
      const ctx = parseTraceparent(typeof e.traceparent === 'string' ? e.traceparent : null);
      if (ctx && links.length < 128) links.push({ context: ctx, attributes: { 'cloudevents.event_id': e.id, 'cloudevents.event_type': e.type } });
    }
    return tracer.inSpan(
      `send ${destination}`,
      {
        kind: 'producer',
        parent: null,
        links,
        attributes: {
          'messaging.system': this.sink.kind === 'kafka-bridge' ? 'kafka' : undefined,
          'messaging.destination.name': destination,
          'messaging.operation.type': 'send',
          'messaging.operation.name': 'send',
          'messaging.batch.message_count': events.length > 1 ? events.length : undefined,
          'cloudevents.event_id': events.length === 1 ? events[0].id : undefined,
          'cloudevents.event_type': events.length === 1 ? events[0].type : undefined,
          'servry.events.sink': this.sink.kind,
        },
      },
      async (span) => {
        const sent = await this.sink.send(events);
        if (sent.error) {
          span.setAttribute('error.type', 'delivery_failed');
          span.setStatus('error', sent.error);
        }
        return sent;
      },
    );
  }

  private cleanup(): void {
    const now = this.p.now().getTime();
    if (now - this.lastCleanup < 3_600_000) return;
    this.lastCleanup = now;
    const before = new Date(now - (this.opts.retentionDays ?? 7) * 86_400_000).toISOString();
    this.p.store.run(`DELETE FROM "_outbox" WHERE "status" = 'delivered' AND "delivered_at" < ?`, [before]);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Ontvangen

export interface ReceivedEvent {
  /** De CloudEvents-attributen, of null als het bericht geen CloudEvent was. */
  event: Partial<CloudEvent> | null;
  data: unknown;
}

/**
 * Pakt een binnenkomend bericht uit. Ondersteunt de CloudEvents HTTP-binding in structured mode
 * (content-type application/cloudevents+json) en binary mode (ce-*-headers, body = data), zoals
 * Knative, Argo Events en Dapr die afleveren. Een gewoon JSON-bericht komt ongewijzigd terug.
 */
export function readCloudEvent(req: IncomingMessage, body: unknown): ReceivedEvent {
  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  if (contentType.startsWith('application/cloudevents-batch+json')) {
    throw new ValidationError('CloudEvents in batch-modus worden niet ondersteund; stuur één gebeurtenis per verzoek');
  }
  const structured = contentType.startsWith('application/cloudevents+json');
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (structured || (b && b.specversion !== undefined && 'data' in b && typeof b.type === 'string')) {
    if (!b || b.specversion !== '1.0' || typeof b.type !== 'string' || typeof b.id !== 'string') {
      throw new ValidationError('Ongeldig CloudEvent: specversion 1.0, id en type zijn verplicht');
    }
    const { data, data_base64: _ignored, ...attrs } = b;
    return { event: attrs as Partial<CloudEvent>, data };
  }
  const spec = req.headers['ce-specversion'];
  if (spec !== undefined) {
    if (spec !== '1.0' || !req.headers['ce-type'] || !req.headers['ce-id']) {
      throw new ValidationError('Ongeldig CloudEvent: ce-specversion 1.0, ce-id en ce-type zijn verplicht');
    }
    const attrs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.startsWith('ce-') && typeof v === 'string') attrs[k.slice(3)] = v;
    }
    return { event: attrs as Partial<CloudEvent>, data: body };
  }
  return { event: null, data: body };
}
