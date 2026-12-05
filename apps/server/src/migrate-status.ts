// SPDX-License-Identifier: AGPL-3.0-or-later
// `node apps/server/src/main.ts migrate-status [--json]`: lists the applied and pending migrations per module and
// the database's schema_version, and says whether this version may start on the database. Read-only: it creates
// and changes nothing, also on a database that has never been migrated.
//
// Exit code 0 when Servry may start (pending migrations run at the next start), 1 when it would refuse to start,
// 2 on a usage or connection error.

import { existsSync } from 'node:fs';
import { Store, dbKind, migrationStatus, type DbOptions, type MigrationStatus, type ServryModule } from '@servry/core';

const pad = (n: number) => String(n).padStart(4, '0');

export function formatStatus(s: MigrationStatus): string {
  const lines = [`Servry ${s.version}`, `Database schema_version: ${s.schemaVersion ?? '(none; never migrated by a version with the migration registry)'}`, ''];
  for (const m of s.modules) {
    lines.push(`${m.name}`);
    if (!m.applied.length && !m.pending.length) lines.push('  (no migrations)');
    for (const a of m.applied) {
      const note = a.state === 'ok' ? '' : a.state === 'changed' ? '  CHECKSUM MISMATCH' : '  UNKNOWN TO THIS VERSION';
      lines.push(`  applied  ${pad(a.number)} ${a.name}  (${a.appliedAt}, Servry ${a.servryVersion})${note}`);
    }
    for (const p of m.pending) lines.push(`  pending  ${pad(p.number)} ${p.name}`);
  }
  for (const a of s.otherModules) {
    lines.push(`${a.module} (module not loaded)`, `  applied  ${pad(a.number)} ${a.name}  (${a.appliedAt}, Servry ${a.servryVersion})`);
  }
  lines.push('');
  const pending = s.modules.reduce((n, m) => n + m.pending.length, 0);
  if (s.problems.length) {
    lines.push('Servry would refuse to start on this database:', ...s.problems.map((p) => `- ${p}`));
  } else {
    lines.push(pending ? `Servry can start; ${pending} pending migration(s) run at the next start.` : 'Servry can start; the database is up to date.');
  }
  return lines.join('\n');
}

export async function migrateStatus(opts: { db: string; dbOptions: DbOptions; modules: ServryModule[]; version: string; json: boolean }): Promise<number> {
  if (dbKind(opts.db) === 'sqlite') {
    const path = opts.db.replace(/^sqlite:/, '');
    // Opening a missing SQLite file would create it; this command must not change anything.
    if (path === ':memory:' || !existsSync(path)) {
      console.error(`No SQLite database at ${path}. Set SERVRY_DB_URL or SERVRY_DB to the database of the installation.`);
      return 2;
    }
  }
  let store: Store;
  try {
    store = Store.open(opts.db, { ...opts.dbOptions, readOnly: true });
  } catch (err) {
    console.error(`Cannot open the database: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
  try {
    const status = await migrationStatus(store, opts.modules.map((m) => ({ name: m.name, migrations: m.migrations ?? [] })), opts.version);
    console.log(opts.json ? JSON.stringify(status, null, 2) : formatStatus(status));
    return status.problems.length ? 1 : 0;
  } catch (err) {
    console.error(`Cannot read the migration registry: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  } finally {
    await store.close();
  }
}
