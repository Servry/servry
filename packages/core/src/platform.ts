// SPDX-License-Identifier: AGPL-3.0-or-later
// The platform loads modules: each module supplies tables, policies, hooks, routes and sample data.
// This way each subproject (Case Management, ITSM, HR, ...) can become a separate repository and release.

import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FieldDef, Row, TableDef } from './schema.ts';
import { SchemaRegistry } from './schema.ts';
import { Store, type DbOptions } from './db.ts';
import type { PolicyInput } from './access/policy.ts';
import type { Subject } from './access/compile.ts';
import { AccessEngine } from './access/engine.ts';
import { RecordService } from './records.ts';
import { MetricsRegistry, processMetrics, type MetricFamily } from './metrics.ts';
import { EventBus, type EventsOptions } from './events.ts';
import { checkMigrationList, checkRegistry, ensureRegistry, parseVersion, runPendingMigrations, type Migration } from './migrations.ts';
import { log } from './otel/log.ts';
import { taskIndexHints } from './work.ts';

export interface HookContext {
  table: string;
  subject: Subject;
  platform: Platform;
  now: Date;
  /** The record being stored; a before hook may change it. */
  row: Row;
  /** On update and delete: the record as it was. */
  prev?: Row;
  /** Fields that the caller filled in or changed. */
  changed: Set<string>;
}

export type Hook = (ctx: HookContext) => void | Promise<void>;

export interface TableHooks {
  beforeCreate?: Hook;
  afterCreate?: Hook;
  beforeUpdate?: Hook;
  afterUpdate?: Hook;
  beforeDelete?: Hook;
  afterDelete?: Hook;
}

/** Adds derived properties and roles to the user (e.g. account_ids, customer_admin). */
export type SubjectEnricher = (subject: Subject, platform: Platform) => void | Promise<void>;

export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  /** null for routes with auth: 'none' and no valid sign-in. */
  subject: Subject | null;
  platform: Platform;
}

export interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  /** Default 'user': a signed-in user is required. */
  auth?: 'user' | 'none';
  handler: (ctx: RouteContext) => unknown;
  /**
   * Optional error body for this route, for APIs with their own error format (such as the TM Forum Error resource).
   * Used for every error once the route matched, including an invalid request body. Never receives internal details.
   */
  formatError?: (status: number, message: string, details?: unknown) => unknown;
  /** 'raw': the body is passed as a Buffer instead of being parsed as JSON (file uploads). */
  body?: 'json' | 'raw';
  /** Largest body in bytes for this route; the server's limit otherwise. */
  maxBody?: number;
}

/**
 * Background work of a module, such as delivering notifications. The server starts the services of the loaded
 * modules after start-up and stops them, in reverse order, when it shuts down.
 */
export interface ModuleService {
  /** Short name for logs, for example 'tmf-hub'. */
  name: string;
  start(): void | Promise<void>;
  stop(): Promise<void>;
}

export interface ServryModule {
  name: string;
  label: string;
  version: string;
  description?: string;
  /** The problem this module solves, in one sentence, for the `modules` help command and /api/meta. */
  summary?: string;
  /** Where the setup guide is: a path in the repository (for example packages/core/README.md) or an https URL. */
  docs?: string;
  dependsOn?: string[];
  tables?: TableDef[];
  /** Add fields to tables of other modules. */
  extend?: Record<string, FieldDef[]>;
  policies?: PolicyInput[];
  hooks?: Record<string, TableHooks>;
  subjectEnrichers?: SubjectEnricher[];
  routes?: Route[];
  /** Sample data for the demo and development. */
  seed?: (platform: Platform) => void | Promise<void>;
  onReady?: (platform: Platform) => void | Promise<void>;
  /**
   * Numbered migrations for what the declarative sync cannot do (see migrations.ts and docs/migrations.md), in
   * number order: 0001, 0002, ... A released migration never changes.
   */
  migrations?: Migration[];
  /** The module's own Prometheus metrics; runs on every scrape of /metrics. */
  metrics?: (platform: Platform) => MetricFamily[] | Promise<MetricFamily[]>;
  /**
   * The module's part of the web workspace: an absolute folder path. The server serves its files at
   * /modules/<name>/; the workspace imports /modules/<name>/index.js and calls its default export with the
   * workspace kit (see apps/web/README.md).
   */
  web?: { dir: string };
  /** Background services; created and started by Platform.startServices(), stopped by stopServices(). */
  services?: (platform: Platform) => ModuleService[];
}

export interface PlatformOptions {
  /** Connection string: postgres://..., mysql://..., sqlite:path, a SQLite file path or ':memory:'. */
  db?: string;
  /** Password, CA and pool size for PostgreSQL and MySQL (see db/connect.ts). */
  dbOptions?: DbOptions;
  modules: ServryModule[];
  clock?: () => Date;
  /** Events (CloudEvents) through the outbox; off by default. */
  events?: EventsOptions;
  /** Servry product version (SemVer) recorded in the migration registry; defaults to the version of @servry/core. */
  version?: string;
}

/** Version of @servry/core; all Servry packages carry the product version. */
export const SERVRY_VERSION: string = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

function sortModules(modules: ServryModule[]): ServryModule[] {
  const byName = new Map(modules.map((m) => [m.name, m]));
  const out: ServryModule[] = [];
  const state = new Map<string, 'busy' | 'done'>();
  const visit = (m: ServryModule, path: string[]) => {
    if (state.get(m.name) === 'done') return;
    if (state.get(m.name) === 'busy') throw new Error(`Circular dependency between modules: ${[...path, m.name].join(' → ')}`);
    state.set(m.name, 'busy');
    for (const dep of m.dependsOn ?? []) {
      const d = byName.get(dep);
      if (!d) throw new Error(`Module '${m.name}' needs module '${dep}'`);
      visit(d, [...path, m.name]);
    }
    state.set(m.name, 'done');
    out.push(m);
  };
  for (const m of modules) visit(m, []);
  return out;
}

export class Platform {
  readonly schema = new SchemaRegistry();
  readonly store: Store;
  readonly access: AccessEngine;
  readonly records: RecordService;
  readonly modules: ServryModule[];
  readonly metrics = new MetricsRegistry();
  readonly events: EventBus;
  /** Servry product version (SemVer). */
  readonly version: string;
  private clock: () => Date;
  private hooks = new Map<string, TableHooks[]>();
  private enrichers: SubjectEnricher[] = [];
  private running: ModuleService[] = [];

  /**
   * Builds a platform: schema and policies first, then the database: the registry check (read-only; refuses a
   * database that is newer than the code, with a MigrationError, before writing anything), the declarative sync and the pending numbered migrations. Then the
   * system user and the modules' onReady. Use this instead of the constructor.
   */
  static async create(opts: PlatformOptions): Promise<Platform> {
    const store = Store.open(opts.db ?? ':memory:', opts.dbOptions);
    let p: Platform;
    try {
      p = new Platform(opts, store);
      const modules = p.modules.map((m) => ({ name: m.name, migrations: m.migrations ?? [] }));
      // One process at a time: replicas that start together migrate one after the other (T05). The next one
      // finds the database up to date.
      await store.withLock(
        'servry.migrate',
        async () => {
          // Check first, read-only: a database that is newer than the code is refused before anything is written to it.
          await checkRegistry(store, modules, p.version);
          await store.prepareForWrites();
          await ensureRegistry(store);
          const hints = p.access.referencedFields();
          for (const [table, fields] of taskIndexHints(p.schema)) hints.set(table, new Set([...(hints.get(table) ?? []), ...fields]));
          for (const t of p.schema.all()) if (t.index?.length) hints.set(t.name, new Set([...(hints.get(t.name) ?? []), ...t.index]));
          await store.migrate(p.schema, hints);
          await runPendingMigrations(store, modules, p.version, {
            now: () => p.now(),
            onApplied: (module, m, ms) => log.info(`Migration ${module} ${String(m.number).padStart(4, '0')} (${m.name}) applied in ${Math.round(ms)} ms`),
          });
          await p.ensureSystemUser();
        },
        { onWait: () => log.info('Another Servry process is migrating the database; waiting for it to finish') },
      );
    } catch (err) {
      await store.close();
      throw err;
    }
    for (const m of p.modules) await m.onReady?.(p);
    return p;
  }

  /** Use Platform.create(); the constructor only sets up schema, policies and hooks. */
  constructor(opts: PlatformOptions, store: Store) {
    this.store = store;
    this.events = new EventBus(this, opts.events);
    this.clock = opts.clock ?? (() => new Date());
    this.version = opts.version ?? SERVRY_VERSION;
    if (!parseVersion(this.version)) throw new Error(`Servry version '${this.version}' is not a SemVer version`);
    this.modules = sortModules(opts.modules);
    for (const m of this.modules) checkMigrationList(m.name, m.migrations ?? []);
    if (!this.modules.some((m) => m.name === 'core')) throw new Error("The 'core' module is required");
    this.records = new RecordService(this);
    this.access = new AccessEngine(this.schema, (t, id) => this.records.load(t, id));

    for (const m of this.modules) for (const t of m.tables ?? []) this.schema.define(t, m.name);
    for (const m of this.modules) for (const [t, fields] of Object.entries(m.extend ?? {})) this.schema.extend(t, fields);
    this.schema.validateReferences();
    for (const m of this.modules) {
      for (const p of m.policies ?? []) this.access.add(p, m.name);
      for (const [t, h] of Object.entries(m.hooks ?? {})) {
        if (!this.schema.has(t)) throw new Error(`Module '${m.name}' has hooks for unknown table '${t}'`);
        this.hooks.set(t, [...(this.hooks.get(t) ?? []), h]);
      }
      this.enrichers.push(...(m.subjectEnrichers ?? []));
    }
    this.registerMetrics();
  }

  /** Creates and starts the background services of the loaded modules, in module order. Returns their names. */
  async startServices(): Promise<string[]> {
    if (this.running.length) return this.running.map((s) => s.name);
    for (const m of this.modules) {
      for (const service of m.services?.(this) ?? []) {
        await service.start();
        this.running.push(service);
      }
    }
    return this.running.map((s) => s.name);
  }

  /** Stops the running background services in reverse order; one failing service does not stop the others. */
  async stopServices(): Promise<void> {
    const services = this.running.reverse();
    this.running = [];
    for (const service of services) {
      await service.stop().catch((err: unknown) => log.error(`Stopping service ${service.name} failed`, { error: err }));
    }
  }

  /** Closes the database. */
  close(): Promise<void> {
    return this.store.close();
  }

  now(): Date {
    return this.clock();
  }

  private registerMetrics(): void {
    this.metrics.addCollector(processMetrics);
    this.metrics.addCollector(async () => [
      {
        name: 'servry_module_info',
        help: 'Loaded modules and their version',
        type: 'gauge',
        samples: this.modules.map((m) => ({ labels: { module: m.name, version: m.version }, value: 1 })),
      },
      ...(await this.events.metrics()),
    ]);
    for (const m of this.modules) {
      const collect = m.metrics;
      if (collect) this.metrics.addCollector(() => collect(this));
    }
  }

  /** For tests: sets the clock. */
  setClock(clock: () => Date): void {
    this.clock = clock;
  }

  hooksFor(table: string): TableHooks[] {
    return this.hooks.get(table) ?? [];
  }

  private async ensureSystemUser(): Promise<void> {
    if (await this.store.get(`SELECT 1 AS x FROM "user" WHERE "id" = 'system'`)) return;
    const now = this.now().toISOString();
    await this.store.run(
      `INSERT INTO "user" ("id", "name", "kind", "roles", "active", "created_at", "updated_at") VALUES ('system', 'Systeem', 'system', '[]', 0, ?, ?)`,
      [now, now],
    );
  }

  async isEmpty(): Promise<boolean> {
    return !(await this.store.get(`SELECT 1 AS x FROM "user" WHERE "id" <> 'system' LIMIT 1`));
  }

  async seed(): Promise<void> {
    // Sample data should not end up with receivers as events.
    await this.events.withoutEvents(() =>
      this.store.transaction(async () => {
        for (const m of this.modules) await m.seed?.(this);
      }),
    );
  }

  async addTimeline(table: string, recordId: string, kind: string, actor: string | null, data: unknown, at?: string): Promise<void> {
    await this.store.run(
      `INSERT INTO "_timeline" ("table_name", "record_id", "kind", "actor", "at", "data") VALUES (?, ?, ?, ?, ?, ?)`,
      [table, recordId, kind, actor, at ?? this.now().toISOString(), JSON.stringify(data ?? {})],
    );
  }

  /** Builds the user (Subject): roles, the user kind as a role, and additions from modules. */
  async subjectFor(userId: string): Promise<Subject | null> {
    const user = await this.records.load('user', userId);
    if (!user || !user.active) return null;
    const roles = new Set<string>(Array.isArray(user.roles) ? user.roles.map(String) : []);
    if (user.kind) roles.add(String(user.kind));
    const subject: Subject = {
      id: String(user.id),
      name: user.name ?? undefined,
      roles: [...roles],
      groups: [],
      attrs: { kind: user.kind, email: user.email },
      actorType: user.actor_type === 'agent' ? 'agent' : 'person',
    };
    for (const e of this.enrichers) await e(subject, this);
    subject.roles = [...new Set(subject.roles)];
    subject.groups = [...new Set(subject.groups)];
    return subject;
  }

  async subjectForToken(token: string): Promise<Subject | null> {
    if (!token) return null;
    const row = await this.store.get(`SELECT "id" FROM "user" WHERE "api_token_hash" = ?`, [sha256(token)]);
    return row ? this.subjectFor(String(row.id)) : null;
  }

  /** Creates a new API token for a user. Only the hash is stored. */
  async issueToken(userId: string): Promise<string> {
    const token = `servry_${randomBytes(24).toString('base64url')}`;
    await this.store.transaction(async () => {
      await this.store.run(`UPDATE "user" SET "api_token_hash" = ? WHERE "id" = ?`, [sha256(token), userId]);
      await this.addTimeline('user', userId, 'token_issued', 'system', {});
    });
    return token;
  }
}
