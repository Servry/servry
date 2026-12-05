// SPDX-License-Identifier: AGPL-3.0-or-later
// Beheeropdrachten voor een installatie zonder ontwikkelmodus. Gebruikt dezelfde database als de server (SERVRY_DB_URL of SERVRY_DB).
//
//   node apps/server/src/cli.ts create-admin --name "Naam" --email adres@voorbeeld.nl
//
// In Kubernetes: kubectl exec deploy/<naam> -- node apps/server/src/cli.ts create-admin --name ... --email ...

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEM_SUBJECT, dbConfigFromEnv } from '@servry/core';
import { createPlatform } from './app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const database = dbConfigFromEnv(process.env, resolve(here, '../../../data/servry.db'));
const [command, ...rest] = process.argv.slice(2);

function option(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

function usage(): never {
  console.error('Gebruik: node apps/server/src/cli.ts create-admin --name "Naam" --email adres@voorbeeld.nl');
  process.exit(2);
}

if (command !== 'create-admin') usage();
const name = option('name')?.trim();
const email = option('email')?.trim().toLowerCase();
if (!name || !email || !/^[^\s@]+@[^\s@]+$/.test(email)) usage();

const platform = await createPlatform({ db: database.db, dbOptions: database.options });
if ((await platform.records.find('user', { email })).length) {
  console.error(`Er bestaat al een gebruiker met e-mailadres ${email}.`);
  process.exit(1);
}
const user = await platform.records.create(SYSTEM_SUBJECT, 'user', { name, email, kind: 'staff', roles: ['admin'], active: true });
const token = await platform.issueToken(String(user.id));
await platform.close();
console.log(`Beheerder aangemaakt: ${name} (${user.id})`);
console.log(`API-token (wordt niet opnieuw getoond): ${token}`);
