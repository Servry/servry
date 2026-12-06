// SPDX-License-Identifier: AGPL-3.0-or-later
// `node apps/server/src/cli.ts backup <file>`: a consistent copy of a SQLite database through VACUUM INTO, also
// while Servry runs. SQLite is for trying Servry out; PostgreSQL and MySQL are backed up with their own tools
// (docs/operations.md).

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store, dbKind } from '@servry/core';

export class BackupError extends Error {}

/** Writes a copy of the SQLite database `db` to `file`, which must not exist yet. Returns the absolute path. */
export async function backupSqlite(db: string, file: string, cwd = process.cwd()): Promise<string> {
  if (dbKind(db) !== 'sqlite') {
    throw new BackupError('backup only copies a SQLite database. Back up PostgreSQL and MySQL with their own tools; see docs/operations.md.');
  }
  const source = db.replace(/^sqlite:/, '');
  if (source === ':memory:' || !existsSync(source)) throw new BackupError(`No SQLite database at ${source}. Set SERVRY_DB_URL or SERVRY_DB to the database of the installation.`);
  const target = resolve(cwd, file);
  if (existsSync(target)) throw new BackupError(`${target} already exists; choose a new file name.`);
  const store = Store.open(db, { readOnly: true });
  try {
    await store.run('VACUUM INTO ?', [target]);
  } finally {
    await store.close();
  }
  return target;
}
