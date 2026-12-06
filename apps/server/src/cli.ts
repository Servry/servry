// SPDX-License-Identifier: AGPL-3.0-or-later
// Administration commands for an installation without development mode. Uses the same database as the server (SERVRY_DB_URL or SERVRY_DB).
//
//   node apps/server/src/cli.ts create-admin --name "Name" --email name@example.org [--oidc-subject <sub>]
//
// --oidc-subject links the administrator to the 'sub' claim of the OIDC provider, so they can sign in there
// (see docs/sign-in.md).
//
// In Kubernetes: kubectl exec deploy/<name> -- node apps/server/src/cli.ts create-admin --name ... --email ...

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEM_SUBJECT, dbConfigFromEnv } from '@servry/core';
import { ModuleSelectionError, createPlatform, loadModules } from './app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const database = dbConfigFromEnv(process.env, resolve(here, '../../../data/servry.db'));
const [command, ...rest] = process.argv.slice(2);

function option(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

function usage(): never {
  console.error('Usage: node apps/server/src/cli.ts create-admin --name "Name" --email address@example.org [--oidc-subject <sub>]');
  process.exit(2);
}

if (command !== 'create-admin') usage();
const name = option('name')?.trim();
const email = option('email')?.trim().toLowerCase();
const oidcSubject = option('oidc-subject')?.trim() || null;
if (!name || !email || !/^[^\s@]+@[^\s@]+$/.test(email)) usage();

const modules = await loadModules(process.env.SERVRY_MODULES).catch((err: unknown) => {
  if (!(err instanceof ModuleSelectionError)) throw err;
  console.error(err.message);
  process.exit(1);
});
const platform = await createPlatform({ db: database.db, dbOptions: database.options, modules });
if ((await platform.records.find('user', { email })).length) {
  console.error(`A user with email address ${email} already exists.`);
  process.exit(1);
}
const user = await platform.records.create(SYSTEM_SUBJECT, 'user', { name, email, kind: 'staff', roles: ['admin'], active: true, oidc_subject: oidcSubject });
const token = await platform.issueToken(String(user.id));
await platform.close();
console.log(`Administrator created: ${name} (${user.id})`);
console.log(`API token (shown only once): ${token}`);
