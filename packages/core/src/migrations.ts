// SPDX-License-Identifier: AGPL-3.0-or-later
// Numbered migrations and the migration registry (T29).
//
// The declarative sync in Store.migrate only adds tables, columns and indexes. A numbered migration covers what the
// sync cannot do: renaming, changing a type, converting data or cleaning up. Each module that owns tables keeps
// its own sequence in src/migrations/ (0001-<name>.ts, 0002-<name>.ts, ...) and lists it in ServryModule.migrations;
// nothing scans the file system at runtime. Migrations only go forward; going back means restoring a backup.
//
// The registry records every applied migration in "_servry_migration" and the highest Servry version that migrated
// the database in "_servry_meta" (key schema_version). At start-up Servry refuses a database that is newer than the
// code: an applied migration that the code does not know or whose file changed, or a schema_version that is
// higher in major or minor than the running version. See docs/migrations.md.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Store } from './db.ts';
import type { TableSpec } from './db/dialects.ts';

export interface Migration {
  /** Position in the module's sequence, from the file name (0001-... is 1). */
  number: number;
  /** Short name, from the module's `name` export. */
  name: string;
  /** SHA-256 of the migration file (line endings normalised to \n), in hex. */
  checksum: string;
  /**
   * Performs the migration. It runs after the declarative sync, so every table and column of the current
   * metadata exists. On SQLite and PostgreSQL it runs in a transaction together with its registry row; on MySQL,
   * where DDL commits implicitly, it runs without one and must therefore be safe to run again.
   */
  up(store: Store): Promise<void>;
}

/** What a migration file exports. */
export interface MigrationSource {
  name: string;
  up(store: Store): Promise<void>;
}

const FILE_NAME = /^(\d{4})-[a-z0-9][a-z0-9-]*\.ts$/;

/** SHA-256 of a migration's source text, independent of the line endings of the checkout. */
export function migrationChecksum(source: string): string {
  return createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex');
}

/**
 * Describes one migration file for a module's list:
 *
 *   import * as m0001 from './0001-convert-sla-state.ts';
 *   export const migrations = [defineMigration(new URL('./0001-convert-sla-state.ts', import.meta.url), m0001)];
 *
 * The number comes from the file name and the checksum from the file's content.
 */
export function defineMigration(file: URL, source: MigrationSource): Migration {
  const path = fileURLToPath(file);
  const match = FILE_NAME.exec(basename(path));
  if (!match) throw new Error(`Migration file '${basename(path)}' must be named NNNN-short-name.ts`);
  if (typeof source.name !== 'string' || !source.name.trim()) throw new Error(`Migration '${basename(path)}' must export a name`);
  if (typeof source.up !== 'function') throw new Error(`Migration '${basename(path)}' must export async up(store)`);
  return { number: Number(match[1]), name: source.name, checksum: migrationChecksum(readFileSync(path, 'utf8')), up: source.up };
}

/** Checks a module's list: numbers 1, 2, 3, ... without gaps or duplicates, in order. */
export function checkMigrationList(module: string, migrations: Migration[]): void {
  migrations.forEach((m, i) => {
    if (m.number !== i + 1) {
      throw new Error(`Module '${module}': migration ${pad(m.number)} is in position ${i + 1}; number migrations 0001, 0002, ... without gaps and list them in order`);
    }
  });
}

export const MIGRATION_TABLE = '_servry_migration';
export const META_TABLE = '_servry_meta';

export const REGISTRY_TABLES: TableSpec[] = [
  {
    name: MIGRATION_TABLE,
    columns: [
      { name: 'module', kind: 'key', notNull: true },
      { name: 'number', kind: 'bigint', notNull: true },
      { name: 'name', kind: 'text', notNull: true },
      { name: 'checksum', kind: 'text', notNull: true },
      { name: 'applied_at', kind: 'text', notNull: true },
      { name: 'servry_version', kind: 'text', notNull: true },
    ],
    primaryKey: ['module', 'number'],
  },
  {
    name: META_TABLE,
    columns: [
      { name: 'key', kind: 'key', notNull: true },
      { name: 'value', kind: 'text' },
    ],
    primaryKey: ['key'],
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Versions

export interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Parses a SemVer 2.0 version; returns null when it is not one. */
export function parseVersion(v: string): Version | null {
  const m = SEMVER.exec(v.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), prerelease: m[4] ? m[4].split('.') : [] };
}

/** Compares two versions by SemVer 2.0 precedence: negative, zero or positive. */
export function compareVersions(a: Version, b: Version): number {
  for (const k of ['major', 'minor', 'patch'] as const) if (a[k] !== b[k]) return a[k] - b[k];
  if (!a.prerelease.length || !b.prerelease.length) return b.prerelease.length - a.prerelease.length;
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Status and checks

export interface ModuleMigrations {
  name: string;
  migrations: Migration[];
}

export interface AppliedMigration {
  module: string;
  number: number;
  name: string;
  checksum: string;
  appliedAt: string;
  servryVersion: string;
  /** ok, changed (checksum differs from the code), unknown (not in the code) or module-not-loaded. */
  state: 'ok' | 'changed' | 'unknown' | 'module-not-loaded';
}

export interface MigrationStatus {
  /** Version of the running code. */
  version: string;
  /** Highest Servry version that migrated this database; null for a database that has never been migrated. */
  schemaVersion: string | null;
  modules: { name: string; applied: AppliedMigration[]; pending: { number: number; name: string }[] }[];
  /** Applied migrations of modules that this installation does not load. They do not block start-up. */
  otherModules: AppliedMigration[];
  /** Reasons to refuse start-up; empty when Servry may start. */
  problems: string[];
}

/** Raised when Servry must not start on this database. The message names what is wrong and what to do. */
export class MigrationError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Servry cannot start on this database:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    this.name = 'MigrationError';
    this.problems = problems;
  }
}

const pad = (n: number) => String(n).padStart(4, '0');
const majorMinor = (v: Version) => `${v.major}.${v.minor}`;

async function tableExists(store: Store, table: string): Promise<boolean> {
  return (await store.dialect.columns(store, table)).size > 0;
}

/**
 * Reads the registry and compares it with the code. Read-only: it creates nothing, also when the registry tables
 * do not exist yet.
 */
export async function migrationStatus(store: Store, modules: ModuleMigrations[], version: string): Promise<MigrationStatus> {
  const running = parseVersion(version);
  if (!running) throw new Error(`Servry version '${version}' is not a SemVer version`);
  const rows = (await tableExists(store, MIGRATION_TABLE))
    ? await store.all(`SELECT "module", "number", "name", "checksum", "applied_at", "servry_version" FROM "${MIGRATION_TABLE}" ORDER BY "module", "number"`)
    : [];
  const meta = (await tableExists(store, META_TABLE)) ? await store.get(`SELECT "value" FROM "${META_TABLE}" WHERE "key" = ?`, ['schema_version']) : undefined;
  const schemaVersion = meta?.value == null ? null : String(meta.value);

  const problems: string[] = [];
  const known = new Map(modules.map((m) => [m.name, m]));
  const applied = new Map<string, AppliedMigration[]>();
  const otherModules: AppliedMigration[] = [];
  for (const r of rows) {
    const module = String(r.module);
    const number = Number(r.number);
    const entry: AppliedMigration = {
      module,
      number,
      name: String(r.name),
      checksum: String(r.checksum),
      appliedAt: String(r.applied_at),
      servryVersion: String(r.servry_version),
      state: 'ok',
    };
    const mod = known.get(module);
    if (!mod) {
      entry.state = 'module-not-loaded';
      otherModules.push(entry);
      continue;
    }
    const code = mod.migrations.find((m) => m.number === number);
    if (!code) {
      entry.state = 'unknown';
      problems.push(
        `Migration ${module} ${pad(number)} (${entry.name}) was applied by Servry ${entry.servryVersion}, but this version (${version}) does not know it: ` +
          `the database is newer than the code. Start Servry ${entry.servryVersion} or later, or restore the backup made before the upgrade.`,
      );
    } else if (code.checksum !== entry.checksum) {
      entry.state = 'changed';
      problems.push(
        `Migration ${module} ${pad(number)} (${entry.name}) differs from the one that Servry ${entry.servryVersion} applied to this database (checksum mismatch). ` +
          `A released migration must not change. Start the version that matches this database, or restore the backup made before the upgrade.`,
      );
    }
    applied.set(module, [...(applied.get(module) ?? []), entry]);
  }

  if (schemaVersion !== null) {
    const stored = parseVersion(schemaVersion);
    if (!stored) {
      problems.push(`The database records schema_version '${schemaVersion}', which is not a valid version. Restore the backup made before the last upgrade.`);
    } else if (stored.major > running.major || (stored.major === running.major && stored.minor > running.minor)) {
      problems.push(
        `This database was migrated by Servry ${schemaVersion}; this is Servry ${version}. Going back to an older minor or major version is not supported. ` +
          `Start Servry ${majorMinor(stored)} or later, or restore the backup made before the upgrade.`,
      );
    }
  }

  return {
    version,
    schemaVersion,
    modules: modules.map((m) => {
      const done = applied.get(m.name) ?? [];
      const numbers = new Set(done.map((a) => a.number));
      return { name: m.name, applied: done, pending: m.migrations.filter((x) => !numbers.has(x.number)).map((x) => ({ number: x.number, name: x.name })) };
    }),
    otherModules,
    problems,
  };
}

export interface MigrateOptions {
  /** Called after each applied migration, for logging. */
  onApplied?: (module: string, migration: Migration, ms: number) => void;
  now?: () => Date;
}

/** Creates the registry tables when they do not exist yet. */
export async function ensureRegistry(store: Store): Promise<void> {
  for (const spec of REGISTRY_TABLES) await store.ensureTable(spec);
}

/** Throws a MigrationError when Servry must not start on this database. */
export async function checkRegistry(store: Store, modules: ModuleMigrations[], version: string): Promise<MigrationStatus> {
  const status = await migrationStatus(store, modules, version);
  if (status.problems.length) throw new MigrationError(status.problems);
  return status;
}

/**
 * Runs the pending migrations, module by module in the given order and per module in number order, and records
 * each one. Then raises schema_version to the running version (it never lowers it). Call checkRegistry and the
 * declarative sync first.
 */
export async function runPendingMigrations(store: Store, modules: ModuleMigrations[], version: string, opts: MigrateOptions = {}): Promise<number> {
  const status = await checkRegistry(store, modules, version);
  const now = opts.now ?? (() => new Date());
  // DDL commits implicitly on MySQL, so a transaction there would give a false sense of atomicity.
  const transactional = store.dialect.name !== 'mysql';
  let count = 0;
  for (const mod of modules) {
    const pending = new Set(status.modules.find((m) => m.name === mod.name)?.pending.map((p) => p.number));
    for (const m of mod.migrations) {
      if (!pending.has(m.number)) continue;
      const started = performance.now();
      const record = () =>
        store.run(
          `INSERT INTO "${MIGRATION_TABLE}" ("module", "number", "name", "checksum", "applied_at", "servry_version") VALUES (?, ?, ?, ?, ?, ?)`,
          [mod.name, m.number, m.name, m.checksum, now().toISOString(), version],
        );
      try {
        if (transactional) {
          await store.transaction(async () => {
            await m.up(store);
            await record();
          });
        } else {
          await m.up(store);
          await record();
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(`Migration ${mod.name} ${pad(m.number)} (${m.name}) failed: ${reason}`, { cause: err });
      }
      count++;
      opts.onApplied?.(mod.name, m, performance.now() - started);
    }
  }
  await raiseSchemaVersion(store, version);
  return count;
}

async function raiseSchemaVersion(store: Store, version: string): Promise<void> {
  const running = parseVersion(version)!;
  await store.transaction(async () => {
    const row = await store.get(`SELECT "value" FROM "${META_TABLE}" WHERE "key" = ?`, ['schema_version']);
    if (!row) {
      await store.run(store.dialect.insertIgnore(META_TABLE, ['key', 'value'], ['key']), ['schema_version', version]);
      return;
    }
    const stored = parseVersion(String(row.value ?? ''));
    if (!stored || compareVersions(running, stored) > 0) {
      await store.run(`UPDATE "${META_TABLE}" SET "value" = ? WHERE "key" = ?`, [version, 'schema_version']);
    }
  });
}
