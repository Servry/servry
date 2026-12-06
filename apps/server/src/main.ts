// SPDX-License-Identifier: AGPL-3.0-or-later
// Starts the Servry server.
//   SERVRY_DEV=1          development mode: sample data and sign-in through the user switcher (local only!)
//   SERVRY_DB_URL         database: postgres://user@host:5432/db?sslmode=verify-full,
//                         mysql://user@host:3306/db?ssl-mode=verify-identity, or sqlite:path (no password in the URL)
//   SERVRY_DB_PASSWORD    database password, or SERVRY_DB_PASSWORD_FILE with the path of a file that holds it
//   SERVRY_DB_CA_FILE     optional PEM file of the CA that signed the database server's certificate
//   SERVRY_DB=path        database file (default data/servry.db), or :memory: (SQLite; SERVRY_DB_URL wins)
//   SERVRY_SEED=1         load sample data into an empty database, also outside development mode
//   PORT, HOST            default 4310 and 127.0.0.1
//   SERVRY_OPS_PORT       operations port for /healthz, /readyz and /metrics (default 9464; 'off' = disabled)
//   SERVRY_OPS_HOST       address of the operations port (default the same as HOST)
//   SERVRY_EVENTS_SINK    receiver of events as CloudEvents (without this variable they are off)
//   SERVRY_EVENTS_KIND    http (Knative, Argo Events, Dapr, your own service) or kafka-bridge (Strimzi)
//   SERVRY_EVENTS_TOPIC   Kafka topic for kafka-bridge (default servry.events)
//   SERVRY_EVENTS_TOKEN   optional bearer token for the receiver
//   SERVRY_EVENTS_SOURCE  CloudEvents 'source' of this installation (default urn:servry:default)
//   SERVRY_LOG_FORMAT     text or json (default json when NODE_ENV=production, otherwise text)
//   SERVRY_LOG_LEVEL      debug, info (default), warn or error
//   SERVRY_OIDC_ISSUER    sign-in through OpenID Connect (Keycloak, Dex, Entra ID, ...); with SERVRY_OIDC_CLIENT_ID,
//                         SERVRY_OIDC_CLIENT_SECRET(_FILE), SERVRY_OIDC_REDIRECT_URI and SERVRY_SESSION_SECRET(_FILE).
//                         All SERVRY_OIDC_* variables are described in docs/sign-in.md. SCIM provisioning at
//                         /scim/v2 needs a token from `cli.ts create-scim-token` (docs/scim.md)
//   SERVRY_MODULES        modules to load, e.g. case-management,tmf-api (core is always on; default every module;
//                         'core' alone runs only the engine). See `modules` below and docs/10-modules-and-packaging.md
//   SERVRY_ATTACHMENTS_DIR  folder for attachment contents (default: an attachments folder next to a SQLite file;
//                         none for PostgreSQL and MySQL). SERVRY_ATTACHMENTS_S3_BUCKET with SERVRY_ATTACHMENTS_S3_ENDPOINT,
//                         _REGION, _ACCESS_KEY_ID and _SECRET_ACCESS_KEY(_FILE) stores them in S3-compatible storage
//                         instead. SERVRY_ATTACHMENTS_MAX_BYTES is the largest upload (default 25 MiB). See
//                         docs/attachments.md.
//   SERVRY_SMTP_HOST      SMTP relay for outgoing mail of the email module (without it no mail is sent), with
//                         SERVRY_SMTP_SECURITY (starttls, tls, none), _PORT, _USER, _PASSWORD(_FILE), _CA_FILE and _HELO.
//                         SERVRY_MAIL_MAX_BYTES is the largest incoming message (default 25 MiB). See docs/email.md.
//   SERVRY_PUBLIC_URL     web address of Servry, for links in notification emails (docs/notifications.md)
//
// OpenTelemetry through the standard variables from the OTel specification (see docs/08), among others:
//   OTEL_EXPORTER_OTLP_ENDPOINT   base URL of the Collector (OTLP/HTTP, e.g. http://otel-collector:4318);
//                                 without this variable (or a per-signal variant) nothing is exported
//   OTEL_EXPORTER_OTLP_PROTOCOL   http/protobuf (default) or http/json; grpc is not supported
//   OTEL_EXPORTER_OTLP_HEADERS    extra headers, e.g. authorization=Bearer%20...
//   OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES, OTEL_TRACES_SAMPLER(_ARG), OTEL_PROPAGATORS,
//   OTEL_{TRACES,METRICS,LOGS}_EXPORTER (otlp/none), OTEL_SDK_DISABLED
//
// Commands:
//   node apps/server/src/main.ts modules [--json]          available modules, what each solves, what it needs, on or off
//   node apps/server/src/main.ts migrate-status [--json]   applied and pending migrations; read-only (see docs/migrations.md)

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AttachmentsConfigError, EventDispatcher, MigrationError, attachmentsFromEnv, OidcConfigError, OidcProvider, oidcConfigFromEnv, createOpsServer, createServer, dbConfigFromEnv, dbKind, log, setupTelemetry, sinkFromEnv } from '@servry/core';
import type { ServryModule } from '@servry/core';
import { ModuleSelectionError, createPlatform, describeModules, formatModules, loadModules } from './app.ts';
import { migrateStatus } from './migrate-status.ts';

const here = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(resolve(here, '../../../package.json'), 'utf8')) as { version: string };
if (process.argv[2] === 'modules') {
  const overview = await describeModules(process.env.SERVRY_MODULES);
  console.log(process.argv.slice(3).includes('--json') ? JSON.stringify(overview, null, 2) : formatModules(overview));
  process.exit(overview.error ? 1 : 0);
}
async function selectedModules(): Promise<ServryModule[]> {
  try {
    return await loadModules(process.env.SERVRY_MODULES);
  } catch (err) {
    if (!(err instanceof ModuleSelectionError)) throw err;
    console.error(err.message);
    process.exit(1);
  }
}
const modules = await selectedModules();
if (process.argv[2] === 'migrate-status') {
  const target = dbConfigFromEnv(process.env, resolve(here, '../../../data/servry.db'));
  const json = process.argv.slice(3).includes('--json');
  process.exit(await migrateStatus({ db: target.db, dbOptions: target.options, modules, version, json }));
}
// First: logging and OpenTelemetry, so that the startup messages are handled too.
const telemetry = setupTelemetry({ serviceVersion: version });
const dev = process.env.SERVRY_DEV === '1';
const database = dbConfigFromEnv(process.env, resolve(here, '../../../data/servry.db'));
if (dbKind(database.db) === 'sqlite') {
  const path = database.db.replace(/^sqlite:/, '');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
}

let oidc: OidcProvider | null = null;
try {
  const config = oidcConfigFromEnv(process.env);
  oidc = config ? new OidcProvider(config) : null;
} catch (err) {
  if (!(err instanceof OidcConfigError)) throw err;
  log.error(err.message);
  process.exit(1);
}
if (oidc && !oidc.secureCookies) log.warn('SERVRY_OIDC_REDIRECT_URI is not https: session cookies are sent without the Secure flag. Use this only locally.');

// Attachments: S3 or a folder; a single machine with SQLite keeps them next to the database file by default.
let attachments: ReturnType<typeof attachmentsFromEnv> = null;
try {
  const sqliteFile = dbKind(database.db) === 'sqlite' ? database.db.replace(/^sqlite:/, '') : ':memory:';
  attachments = attachmentsFromEnv(process.env, sqliteFile !== ':memory:' ? resolve(dirname(sqliteFile), 'attachments') : undefined);
} catch (err) {
  if (!(err instanceof AttachmentsConfigError)) throw err;
  log.error(err.message);
  process.exit(1);
}

const sink = sinkFromEnv();
const platform = await createPlatform({
  db: database.db,
  dbOptions: database.options,
  modules,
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
  log.info('Sample data loaded.');
}

const port = Number(process.env.PORT ?? 4310);
const host = process.env.HOST ?? '127.0.0.1';
if (dev && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  log.warn('Warning: development mode is on at a non-local address. Anyone can then act as any user.');
}
const show = (h: string, p: number) => `http://${h.includes(':') ? `[${h}]` : h}:${p}`;

/** URL without credentials or query string, for the log. */
function safeUrl(url: string): string {
  const u = new URL(url);
  u.username = '';
  u.password = '';
  u.search = '';
  return u.toString();
}

const dispatcher = sink ? new EventDispatcher(platform, sink) : null;
dispatcher?.start();
// Background services of the selected modules, such as TMF621 notifications to /hub subscribers.
const services = await platform.startServices();
// Check the provider once at start-up; sign-in retries on its own, so an unreachable provider does not stop Servry.
if (oidc) await oidc.discovery().catch((err: Error) => log.warn(`The OIDC provider is not reachable yet: ${err.message}`));

let ready = true;
const server = createServer(platform, { dev, oidc, attachments, webRoot: resolve(here, '../../web') }).listen(port, host, () => {
  log.info(`Servry ${version} is running at ${show(host, port)}${dev ? ' (development mode)' : ''}`);
  log.info(`Modules: ${platform.modules.map((m) => `${m.label} ${m.version}`).join(', ')}`);
  if (services.length) log.info(`Background services: ${services.join(', ')}`);
  if (oidc) log.info(`Sign-in through OpenID Connect at ${new URL(oidc.config.issuer).origin}${oidc.config.audience.length ? ', also for bearer JWTs on the API' : ''}`);
  if (sink) log.info(`Events (CloudEvents) via ${sink.kind} to ${safeUrl(sink.target)}`);
  log.info(attachments ? `Attachments in ${attachments.store.describe}` : 'Attachments are off: set SERVRY_ATTACHMENTS_DIR or SERVRY_ATTACHMENTS_S3_BUCKET');
  for (const line of telemetry.describe()) log.info(line);
});

const opsPort = process.env.SERVRY_OPS_PORT ?? '9464';
const ops = opsPort === 'off' ? null : createOpsServer(platform, { ready: () => ready });
if (ops) {
  // In production, stop (Kubernetes restarts the pod); locally, keep running without the operations port.
  ops.on('error', (err: Error & { code?: string }) => {
    log.error(`Management port ${opsPort} is not available (${err.code ?? err.message}).${dev ? ' Servry keeps running without a management port.' : ''}`);
    if (!dev) process.exit(1);
  });
  const opsHost = process.env.SERVRY_OPS_HOST ?? host;
  ops.listen(Number(opsPort), opsHost, () => log.info(`Management port (/healthz, /readyz, /metrics) at ${show(opsHost, Number(opsPort))}`));
}

// Shut down cleanly (Kubernetes sends SIGTERM): first stop being 'ready', then finish running requests,
// try to deliver events that are still waiting (what fails stays in the outbox), and
// send spans, metrics and log lines that are still queued to the Collector.
let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  ready = false;
  log.info(`${signal} received, Servry is shutting down...`);
  setTimeout(() => process.exit(1), 25_000).unref();
  await new Promise<void>((done) => server.close(() => done()));
  await platform.stopServices();
  // One last delivery round (what fails stays in the outbox), then give up the lease so another replica takes over.
  if (dispatcher) await dispatcher.stop(5000);
  // Telemetry before the database: the last metrics export still reads from the database (e.g. open cases).
  log.info('Servry has stopped.');
  await Promise.race([telemetry.shutdown(), new Promise((done) => setTimeout(done, 5000))]).catch(() => undefined);
  ops?.close();
  await platform.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
