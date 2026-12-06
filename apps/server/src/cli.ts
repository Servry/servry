// SPDX-License-Identifier: AGPL-3.0-or-later
// Administration commands for an installation without development mode. Uses the same database as the server (SERVRY_DB_URL or SERVRY_DB).
//
//   node apps/server/src/cli.ts create-admin --name "Name" --email name@example.org [--oidc-subject <sub>]
//   node apps/server/src/cli.ts create-scim-token
//
// --oidc-subject links the administrator to the 'sub' claim of the OIDC provider, so they can sign in there
// (see docs/sign-in.md). create-scim-token prints a new token for SCIM provisioning (see docs/scim.md); the previous
// SCIM token stops working.
//
// In Kubernetes: kubectl exec deploy/<name> -- node apps/server/src/cli.ts create-admin --name ... --email ...

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEM_SUBJECT, dbConfigFromEnv, issueScimToken } from '@servry/core';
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
  console.error('       node apps/server/src/cli.ts create-scim-token');
  process.exit(2);
}

if (command !== 'create-admin' && command !== 'create-scim-token') usage();
async function open() {
  const modules = await loadModules(process.env.SERVRY_MODULES).catch((err: unknown) => {
    if (!(err instanceof ModuleSelectionError)) throw err;
    console.error(err.message);
    process.exit(1);
  });
  return createPlatform({ db: database.db, dbOptions: database.options, modules });
}
if (command === 'create-scim-token') {
  const platform = await open();
  const token = await issueScimToken(platform);
  await platform.close();
  console.log('SCIM base URL: https://<your Servry address>/scim/v2');
  console.log(`SCIM token (shown only once; the previous SCIM token no longer works): ${token}`);
  process.exit(0);
}
const name = option('name')?.trim();
const email = option('email')?.trim().toLowerCase();
const oidcSubject = option('oidc-subject')?.trim() || null;
if (!name || !email || !/^[^\s@]+@[^\s@]+$/.test(email)) usage();

const platform = await open();
if ((await platform.records.find('user', { email })).length) {
  console.error(`A user with email address ${email} already exists.`);
  process.exit(1);
}
const user = await platform.records.create(SYSTEM_SUBJECT, 'user', { name, email, kind: 'staff', roles: ['admin'], active: true, oidc_subject: oidcSubject });
const token = await platform.issueToken(String(user.id));
await platform.close();
console.log(`Administrator created: ${name} (${user.id})`);
console.log(`API token (shown only once): ${token}`);
