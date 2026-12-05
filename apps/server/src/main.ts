// SPDX-License-Identifier: AGPL-3.0-or-later
// Start de Servry-server.
//   SERVRY_DEV=1          ontwikkelmodus: voorbeelddata en inloggen via gebruikerswisselaar (alleen lokaal!)
//   SERVRY_DB_URL         database: postgres://user@host:5432/db?sslmode=verify-full,
//                         mysql://user@host:3306/db?ssl-mode=verify-identity, or sqlite:path (no password in the URL)
//   SERVRY_DB_PASSWORD    database password, or SERVRY_DB_PASSWORD_FILE with the path of a file that holds it
//   SERVRY_DB_CA_FILE     optional PEM file of the CA that signed the database server's certificate
//   SERVRY_DB=pad         databasebestand (standaard data/servry.db), of :memory: (SQLite; SERVRY_DB_URL wins)
//   SERVRY_SEED=1         voorbeelddata laden in een lege database, ook buiten ontwikkelmodus
//   PORT, HOST            standaard 4310 en 127.0.0.1
//   SERVRY_OPS_PORT       beheerpoort voor /healthz, /readyz en /metrics (standaard 9464; 'off' = uit)
//   SERVRY_OPS_HOST       adres van de beheerpoort (standaard gelijk aan HOST)
//   SERVRY_EVENTS_SINK    afnemer van gebeurtenissen als CloudEvents (zonder deze variabele staan ze uit)
//   SERVRY_EVENTS_KIND    http (Knative, Argo Events, Dapr, eigen dienst) of kafka-bridge (Strimzi)
//   SERVRY_EVENTS_TOPIC   Kafka-topic bij kafka-bridge (standaard servry.events)
//   SERVRY_EVENTS_TOKEN   optioneel bearer-token voor de afnemer
//   SERVRY_EVENTS_SOURCE  CloudEvents-'source' van deze installatie (standaard urn:servry:default)
//   SERVRY_LOG_FORMAT     text of json (standaard json als NODE_ENV=production, anders text)
//   SERVRY_LOG_LEVEL      debug, info (standaard), warn of error
//
// OpenTelemetry via de standaardvariabelen uit de OTel-specificatie (zie docs/08), o.a.:
//   OTEL_EXPORTER_OTLP_ENDPOINT   basis-URL van de Collector (OTLP/HTTP, bijv. http://otel-collector:4318);
//                                 zonder deze variabele (of een variant per signaal) wordt niets geëxporteerd
//   OTEL_EXPORTER_OTLP_PROTOCOL   http/protobuf (standaard) of http/json; grpc wordt niet ondersteund
//   OTEL_EXPORTER_OTLP_HEADERS    extra headers, bijv. authorization=Bearer%20...
//   OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES, OTEL_TRACES_SAMPLER(_ARG), OTEL_PROPAGATORS,
//   OTEL_{TRACES,METRICS,LOGS}_EXPORTER (otlp/none), OTEL_SDK_DISABLED
//
// Commands:
//   node apps/server/src/main.ts migrate-status [--json]   applied and pending migrations; read-only (see docs/migrations.md)

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventDispatcher, MigrationError, createOpsServer, createServer, dbConfigFromEnv, dbKind, log, setupTelemetry, sinkFromEnv } from '@servry/core';
import { HubDispatcher } from '@servry/tmf-api';
import { DEFAULT_MODULES, createPlatform } from './app.ts';
import { migrateStatus } from './migrate-status.ts';

const here = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(resolve(here, '../../../package.json'), 'utf8')) as { version: string };
if (process.argv[2] === 'migrate-status') {
  const target = dbConfigFromEnv(process.env, resolve(here, '../../../data/servry.db'));
  const json = process.argv.slice(3).includes('--json');
  process.exit(await migrateStatus({ db: target.db, dbOptions: target.options, modules: DEFAULT_MODULES, version, json }));
}
// Als eerste: logging en OpenTelemetry, zodat ook de opstartmeldingen goed gaan.
const telemetry = setupTelemetry({ serviceVersion: version });
const dev = process.env.SERVRY_DEV === '1';
const database = dbConfigFromEnv(process.env, resolve(here, '../../../data/servry.db'));
if (dbKind(database.db) === 'sqlite') {
  const path = database.db.replace(/^sqlite:/, '');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
}

const sink = sinkFromEnv();
const platform = await createPlatform({
  db: database.db,
  dbOptions: database.options,
  version,
  events: { enabled: !!sink, source: process.env.SERVRY_EVENTS_SOURCE || undefined },
}).catch(async (err: unknown) => {
  // A database that is newer than this code: stop with a clear message and a non-zero exit code, so /readyz never
  // reports ok and Kubernetes keeps the previous version running.
  if (!(err instanceof MigrationError)) throw err;
  log.error(err.message);
  await Promise.race([telemetry.shutdown(), new Promise((done) => setTimeout(done, 5000))]).catch(() => undefined);
  process.exit(1);
});
telemetry.attachMetrics(platform.metrics);
if ((await platform.isEmpty()) && (dev || process.env.SERVRY_SEED === '1')) {
  await platform.seed();
  log.info('Voorbeelddata geladen.');
}

const port = Number(process.env.PORT ?? 4310);
const host = process.env.HOST ?? '127.0.0.1';
if (dev && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  log.warn('Let op: ontwikkelmodus staat aan op een niet-lokaal adres. Iedereen kan zich dan als elke gebruiker voordoen.');
}
const show = (h: string, p: number) => `http://${h.includes(':') ? `[${h}]` : h}:${p}`;

/** URL zonder inloggegevens of querystring, voor in de log. */
function safeUrl(url: string): string {
  const u = new URL(url);
  u.username = '';
  u.password = '';
  u.search = '';
  return u.toString();
}

const dispatcher = sink ? new EventDispatcher(platform, sink) : null;
dispatcher?.start();
// TMF621 notifications to /hub subscribers (packages/tmf-api/src/hub.ts). Independent of the CloudEvents sink.
const hubDispatcher = new HubDispatcher(platform);
hubDispatcher.start();

let ready = true;
const server = createServer(platform, { dev, webRoot: resolve(here, '../../web') }).listen(port, host, () => {
  log.info(`Servry ${version} draait op ${show(host, port)}${dev ? ' (ontwikkelmodus)' : ''}`);
  log.info(`Modules: ${platform.modules.map((m) => `${m.label} ${m.version}`).join(', ')}`);
  if (sink) log.info(`Gebeurtenissen (CloudEvents) via ${sink.kind} naar ${safeUrl(sink.target)}`);
  for (const line of telemetry.describe()) log.info(line);
});

const opsPort = process.env.SERVRY_OPS_PORT ?? '9464';
const ops = opsPort === 'off' ? null : createOpsServer(platform, { ready: () => ready });
if (ops) {
  // In productie stoppen (Kubernetes start de pod opnieuw); lokaal gewoon doordraaien zonder beheerpoort.
  ops.on('error', (err: Error & { code?: string }) => {
    log.error(`Beheerpoort ${opsPort} is niet beschikbaar (${err.code ?? err.message}).${dev ? ' Servry draait door zonder beheerpoort.' : ''}`);
    if (!dev) process.exit(1);
  });
  const opsHost = process.env.SERVRY_OPS_HOST ?? host;
  ops.listen(Number(opsPort), opsHost, () => log.info(`Beheerpoort (/healthz, /readyz, /metrics) op ${show(opsHost, Number(opsPort))}`));
}

// Netjes afsluiten (Kubernetes stuurt SIGTERM): eerst niet meer 'ready', dan lopende verzoeken afmaken,
// gebeurtenissen die nog klaarstaan proberen af te leveren (wat niet lukt, blijft in de outbox staan), en
// spans, metrics en logregels die nog in de wachtrij staan naar de Collector sturen.
let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  ready = false;
  log.info(`${signal} ontvangen, Servry sluit af...`);
  setTimeout(() => process.exit(1), 25_000).unref();
  await new Promise<void>((done) => server.close(() => done()));
  await hubDispatcher.stop();
  if (dispatcher) {
    await dispatcher.stop();
    await Promise.race([dispatcher.flush(), new Promise((done) => setTimeout(done, 5000))]).catch(() => undefined);
  }
  // Telemetrie vóór de database: de laatste metrics-export leest nog uit de database (bijv. open zaken).
  log.info('Servry is gestopt.');
  await Promise.race([telemetry.shutdown(), new Promise((done) => setTimeout(done, 5000))]).catch(() => undefined);
  ops?.close();
  await platform.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
