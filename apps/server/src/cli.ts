// SPDX-License-Identifier: AGPL-3.0-or-later
// Administration commands for an installation without development mode. Uses the same database as the server (SERVRY_DB_URL or SERVRY_DB).
//
//   node apps/server/src/cli.ts create-admin --name "Name" --email name@example.org [--oidc-subject <sub>]
//   node apps/server/src/cli.ts create-scim-token
//   node apps/server/src/cli.ts backup <file>
//   node apps/server/src/cli.ts config export <folder>
//   node apps/server/src/cli.ts config import <folder> [--dry-run] [--prune]
//   node apps/server/src/cli.ts seed --list | <scenario> [<scenario> ...]
//
// --oidc-subject links the administrator to the 'sub' claim of the OIDC provider, so they can sign in there
// (see docs/sign-in.md). create-scim-token prints a new token for SCIM provisioning (see docs/scim.md); the previous
// SCIM token stops working. backup writes a consistent copy of a SQLite database to a new file, also while
// Servry runs (see docs/operations.md for PostgreSQL and MySQL). config exports the configuration tables (SLA
// policies, groups, CRM connectors, alert sources) to one JSON file each, and imports them with a preview first; see
// docs/03-architecture.md (configuration as code). seed loads fictional demo data of one or more scenarios, such as
// telecom consumers or business customers, also into an installation that is in use; loading it again adds nothing
// (see docs/demo-data.md).
//
// In Kubernetes: kubectl exec deploy/<name> -- node apps/server/src/cli.ts create-admin --name ... --email ...

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, SYSTEM_SUBJECT, applyImport, dbConfigFromEnv, exportConfig, formatPlan, issueScimToken, planImport } from '@servry/core';
import { ModuleSelectionError, createPlatform, loadModules } from './app.ts';
import { BackupError, backupSqlite } from './backup.ts';

const here = dirname(fileURLToPath(import.meta.url));
const database = dbConfigFromEnv(process.env, resolve(here, '../../../data/servry.db'));
const [command, ...rest] = process.argv.slice(2);

function option(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

function usage(): never {
  console.error('Usage: node apps/server/src/cli.ts create-admin --name "Name" --email address@example.org [--oidc-subject <sub>]');
  console.error('       node apps/server/src/cli.ts create-token --email address@example.org');
  console.error('       node apps/server/src/cli.ts create-scim-token');
  console.error('       node apps/server/src/cli.ts backup <file>');
  console.error('       node apps/server/src/cli.ts config export <folder>');
  console.error('       node apps/server/src/cli.ts config import <folder> [--dry-run] [--prune]');
  console.error('       node apps/server/src/cli.ts seed --list | <scenario> [<scenario> ...]');
  process.exit(2);
}

if (!['create-admin', 'create-token', 'create-scim-token', 'backup', 'config', 'seed'].includes(command)) usage();
if (command === 'backup') {
  if (rest.length !== 1 || rest[0].startsWith('--')) usage();
  try {
    console.log(`Backup written: ${await backupSqlite(database.db, rest[0])}`);
    process.exit(0);
  } catch (err) {
    if (!(err instanceof BackupError)) throw err;
    console.error(err.message);
    process.exit(1);
  }
}
async function open() {
  const modules = await loadModules(process.env.SERVRY_MODULES).catch((err: unknown) => {
    if (!(err instanceof ModuleSelectionError)) throw err;
    console.error(err.message);
    process.exit(1);
  });
  return createPlatform({ db: database.db, dbOptions: database.options, modules });
}
if (command === 'config') {
  const [action, folder, ...flags] = rest;
  const unknown = flags.filter((f) => f !== '--dry-run' && f !== '--prune');
  if (!folder || folder.startsWith('--') || unknown.length || (action === 'export' && flags.length) || (action !== 'export' && action !== 'import')) usage();
  const platform = await open();
  try {
    if (action === 'export') {
      for (const f of await exportConfig(platform, folder)) console.log(`${f.file}: ${f.records} record(s)`);
    } else {
      const prune = flags.includes('--prune');
      const plan = await planImport(platform, folder, { prune });
      console.log(formatPlan(plan, { prune }));
      if (flags.includes('--dry-run')) console.log('Dry run: nothing was changed.');
      else if (plan.changes.length) {
        await applyImport(platform, plan);
        console.log('Imported.');
      }
    }
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await platform.close();
  }
  process.exit(process.exitCode ?? 0);
}
if (command === 'seed') {
  const { ScenarioError, findScenario, loadScenario, scenarios } = await import('@servry/case-management');
  if (rest.length === 1 && rest[0] === '--list') {
    for (const s of scenarios) console.log(`${s.name.padEnd(14)} ${s.description}`);
    process.exit(0);
  }
  if (!rest.length || rest.some((a) => a.startsWith('--'))) usage();
  try {
    for (const name of rest) findScenario(name);
  } catch (err) {
    if (!(err instanceof ScenarioError)) throw err;
    console.error(err.message);
    process.exit(2);
  }
  const platform = await open();
  try {
    if (!platform.modules.some((m) => m.name === 'case-management')) {
      console.error('Demo data needs the case-management module; it is not in SERVRY_MODULES.');
      process.exitCode = 1;
    } else {
      for (const name of new Set(rest)) {
        const r = await loadScenario(platform, name);
        const skipped = r.skipped ? `, ${r.skipped} skipped because their module is not loaded` : '';
        console.log(`${r.scenario}: ${r.created} record(s) created, ${r.existing} already there${skipped}.`);
      }
    }
  } finally {
    await platform.close();
  }
  process.exit(process.exitCode ?? 0);
}
if (command === 'create-scim-token') {
  const platform = await open();
  const token = await issueScimToken(platform);
  await platform.close();
  console.log('SCIM base URL: https://<your Servry address>/scim/v2');
  console.log(`SCIM token (shown only once; the previous SCIM token no longer works): ${token}`);
  process.exit(0);
}
if (command === 'create-token') {
  // Recovery for someone with access to the server: a new API token for an active administrator, for example when
  // the token from create-admin was lost. Other users get their tokens from an administrator.
  const email = option('email')?.trim().toLowerCase();
  if (!email || rest.length !== 2) usage();
  const platform = await open();
  const [user] = await platform.records.find('user', { email });
  if (!user || user.active === false || !Array.isArray(user.roles) || !user.roles.includes('admin')) {
    await platform.close();
    console.error(`No active administrator with email address ${email}.`);
    process.exit(1);
  }
  const token = await platform.issueToken(String(user.id));
  await platform.close();
  console.log(`API token for ${String(user.name)} (shown only once; the previous token of this user no longer works): ${token}`);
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
