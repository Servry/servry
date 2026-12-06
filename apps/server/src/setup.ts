// SPDX-License-Identifier: AGPL-3.0-or-later
// `servry setup`: connects Servry to an existing PostgreSQL or MySQL database (the connector variant of
// docs/09-target-architecture-and-releases.md) and writes the configuration for it. See docs/installation.md.
//
//   node apps/server/src/setup.ts                 asks the questions
//   node apps/server/src/setup.ts --yes --target helm --db-url 'postgres://servry@db.example.org:5432/servry' \
//        --password-file ./db-password             no questions (CI)
//
// The output is Helm values (--target helm), a .env for compose.connector.yaml (--target compose) or an
// environment file for `node --env-file` or a systemd EnvironmentFile (--target env). It never contains the
// password: Helm reads it from a Kubernetes Secret, the other targets from a file.
//
// Before writing, the setup checks the database: connection and TLS, version, permission to create tables, and
// then creates or updates Servry's tables (skip with --no-migrate, or skip every check with --no-check, for a
// database that is not reachable from where the setup runs).
//
// Exit code 0 on success, 1 when the check fails, 2 on a usage error.

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { MigrationError, Store, dbKind, type DbOptions } from '@servry/core';
import { ModuleSelectionError, createPlatform, loadModules } from './app.ts';

export type Target = 'compose' | 'helm' | 'env';
type Family = 'postgres' | 'mysql' | 'sqlite';

export interface SetupIo {
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
  env: NodeJS.ProcessEnv;
  cwd: string;
}

/** What the setup writes. Holds names and paths only, never the password itself. */
export interface SetupChoices {
  target: Target;
  /** The connection string, without a password. */
  db: string;
  /** compose and env: the file with the password, as an absolute path. */
  passwordFile?: string;
  /** helm: the Kubernetes Secret with the password. */
  passwordSecret?: { name: string; key: string };
  /** compose and env: a CA file for a private CA, as an absolute path. */
  caFile?: string;
  /** helm: the Kubernetes Secret with that CA. */
  caSecret?: { name: string; key: string };
}

export class SetupError extends Error {}
class UsageError extends Error {}

const DEFAULT_OUTPUT: Record<Target, string> = { compose: '.env', helm: 'servry-values.yaml', env: 'servry.env' };
const DEFAULT_PORT = { postgres: 5432, mysql: 3306 } as const;
const MIN_POSTGRES = 140000; // server_version_num of PostgreSQL 14
const MIN_MYSQL = [8, 0, 17] as const; // utf8mb4_0900_bin

const here = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------------------------------------------
// Options

interface Options {
  target?: Target;
  dbUrl?: string;
  passwordFile?: string;
  passwordSecret?: string;
  caFile?: string;
  caSecret?: string;
  output?: string;
  yes: boolean;
  check: boolean;
  migrate: boolean;
  force: boolean;
  help: boolean;
}

const VALUE_OPTIONS = ['target', 'db-url', 'password-file', 'password-secret', 'ca-file', 'ca-secret', 'output'] as const;

export function parseArgs(argv: string[]): Options {
  const o: Options = { yes: false, check: true, migrate: true, force: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const name = flag.replace(/^--/, '');
    if ((VALUE_OPTIONS as readonly string[]).includes(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined || value === '') throw new UsageError(`${flag} needs a value`);
      if (name === 'target') {
        if (value !== 'compose' && value !== 'helm' && value !== 'env') throw new UsageError('--target must be compose, helm or env');
        o.target = value;
      } else if (name === 'db-url') o.dbUrl = value;
      else if (name === 'password-file') o.passwordFile = value;
      else if (name === 'password-secret') o.passwordSecret = value;
      else if (name === 'ca-file') o.caFile = value;
      else if (name === 'ca-secret') o.caSecret = value;
      else o.output = value;
    } else if (flag === '--yes' || flag === '-y') o.yes = true;
    else if (flag === '--no-check') o.check = false;
    else if (flag === '--no-migrate') o.migrate = false;
    else if (flag === '--force') o.force = true;
    else if (flag === '--help' || flag === '-h') o.help = true;
    else throw new UsageError(`Unknown option ${arg}`);
  }
  return o;
}

const USAGE = `Usage: node apps/server/src/setup.ts [options]

Without --yes the setup asks for what the options do not give. With --yes it asks nothing (for CI).

  --target compose|helm|env   where Servry runs: Compose on one machine, Kubernetes with the Helm chart, or an
                              environment file for node --env-file or systemd
  --db-url URL                postgres://user@host:5432/database?sslmode=verify-full or
                              mysql://user@host:3306/database?ssl-mode=verify-identity (no password in the URL)
  --password-file PATH        file with the database password; the output refers to it (compose, env) and the
                              check reads it; the password itself is never written anywhere
  --password-secret NAME[:KEY] helm: the Kubernetes Secret with the password (default servry-db:password)
  --ca-file PATH              the CA that signed the database server's certificate, when it is not a public CA
  --ca-secret NAME[:KEY]      helm: the Kubernetes Secret with that CA (default servry-db-ca:ca.crt with --ca-file)
  --output PATH               where to write (default .env, servry-values.yaml or servry.env)
  --force                     overwrite an existing output file
  --no-migrate                check only; Servry creates its tables at its first start
  --no-check                  write the configuration without connecting (database not reachable from here)
  --yes, -y                   no questions
`;

function secretRef(value: string, defaultKey: string): { name: string; key: string } {
  const [name, key = defaultKey] = value.split(':');
  // Kubernetes object names (RFC 1123 subdomain) and Secret keys.
  if (!/^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/.test(name)) throw new UsageError(`'${name}' is not a valid Kubernetes Secret name`);
  if (!/^[-._a-zA-Z0-9]{1,253}$/.test(key)) throw new UsageError(`'${key}' is not a valid Secret key`);
  return { name, key };
}

/** Checks a connection string and returns its family. Never repeats a password that was put in the URL. */
export function checkDbUrl(db: string): Family {
  let kind: Family;
  try {
    kind = dbKind(db);
  } catch {
    throw new UsageError('The database URL must start with postgres://, mysql:// or sqlite:');
  }
  if (kind === 'sqlite') return kind;
  let url: URL;
  try {
    url = new URL(db);
  } catch {
    throw new UsageError('The database URL is not a valid URL');
  }
  if (url.password) throw new UsageError('Remove the password from the database URL; give it with --password-file');
  if (!url.username || !url.hostname) throw new UsageError('The database URL needs a user and a host, for example postgres://servry@db.example.org:5432/servry');
  if (/[\s'"\\]/.test(db)) throw new UsageError('The database URL contains spaces or quotes; percent-encode them');
  const mode = url.searchParams.get(kind === 'postgres' ? 'sslmode' : 'ssl-mode');
  if (mode === 'disable' || mode === 'disabled') {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!(host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.')))) {
      throw new UsageError('TLS can only be turned off for a database on this machine (localhost)');
    }
  }
  return kind;
}

const safePath = (path: string, what: string): string => {
  if (/[\r\n'"\\]/.test(path)) throw new UsageError(`The path of the ${what} contains quotes or line breaks`);
  return path;
};

// ---------------------------------------------------------------------------------------------------------------
// Output

const header = (what: string) =>
  [`# ${what}`, '# Written by servry setup. Contains no password.'].join('\n');

/** Helm values for the chart's connector mode (deploy/helm/servry/values.yaml, database.connector). */
export function renderHelmValues(c: SetupChoices): string {
  if (!c.passwordSecret && dbKind(c.db) !== 'sqlite') throw new Error('passwordSecret is required');
  if (dbKind(c.db) === 'sqlite') {
    return `${header('Servry Helm values: SQLite, for trying Servry out only.')}\ndatabase:\n  mode: sqlite\n`;
  }
  const s = JSON.stringify;
  const lines = [
    header('Servry Helm values: an existing database (database.mode connector).'),
    '# Use: helm install servry oci://ghcr.io/servry/charts/servry -f <this file>',
    'database:',
    '  mode: connector',
    '  connector:',
    `    url: ${s(c.db)}`,
    '    passwordSecret:',
    `      name: ${s(c.passwordSecret!.name)}`,
    `      key: ${s(c.passwordSecret!.key)}`,
  ];
  if (c.caSecret) lines.push('    caSecret:', `      name: ${s(c.caSecret.name)}`, `      key: ${s(c.caSecret.key)}`);
  return lines.join('\n') + '\n';
}

/** A .env for compose.connector.yaml, or an environment file for node --env-file and systemd. */
export function renderEnv(c: SetupChoices): string {
  const v = (value: string) => `'${value}'`;
  if (c.target === 'compose') {
    if (!c.passwordFile) throw new Error('passwordFile is required');
    const lines = [
      header('Servry with an existing database, for compose.connector.yaml.'),
      '# Use: docker compose up -d   (COMPOSE_FILE below selects compose.connector.yaml)',
      'COMPOSE_FILE=compose.connector.yaml',
      `SERVRY_DB_URL=${v(c.db)}`,
      '# Files on this machine; Compose mounts them into the container as secrets.',
      `DB_PASSWORD_FILE=${v(c.passwordFile)}`,
    ];
    if (c.caFile) lines.push(`DB_CA_FILE=${v(c.caFile)}`);
    return lines.join('\n') + '\n';
  }
  const lines = [header('Servry database settings.'), '# Use: node --env-file=<this file> apps/server/src/main.ts', `SERVRY_DB_URL=${v(c.db)}`];
  if (c.passwordFile) lines.push(`SERVRY_DB_PASSWORD_FILE=${v(c.passwordFile)}`);
  if (c.caFile) lines.push(`SERVRY_DB_CA_FILE=${v(c.caFile)}`);
  return lines.join('\n') + '\n';
}

export const render = (c: SetupChoices): string => (c.target === 'helm' ? renderHelmValues(c) : renderEnv(c));

// ---------------------------------------------------------------------------------------------------------------
// Check

/** A clear message for a failed connection, without the password or the server's own error text. */
export function explain(err: unknown, db: string): string {
  if (err instanceof SetupError) return err.message;
  if (!(err instanceof Error)) return 'Unknown error';
  let where = 'the database';
  try {
    const kind = dbKind(db);
    if (kind !== 'sqlite') {
      const u = new URL(db);
      where = `${u.hostname}:${u.port || DEFAULT_PORT[kind]}`;
    }
  } catch {
    /* not a URL; keep the general wording */
  }
  const cause = (err as { cause?: { code?: unknown } }).cause;
  const code = typeof cause?.code === 'string' ? cause.code : '';
  if (err.message === 'TLS connection refused') {
    if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return `The certificate of ${where} does not match the host name. Use the name in the certificate as host.`;
    if (code === 'CERT_HAS_EXPIRED') return `The certificate of ${where} has expired.`;
    if (/SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)/.test(code)) {
      return `The certificate of ${where} is not signed by a trusted CA. Give the CA that signed it with --ca-file.`;
    }
    return `The TLS connection to ${where} failed${code ? ` (${code})` : ''}.`;
  }
  if (['Database connection lost', 'Sending to the database failed', 'Timed out waiting for a connection'].includes(err.message)) {
    if (code === 'ECONNREFUSED') return `Connection refused by ${where}. Is the database running, and is that the right port?`;
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Host not found: ${where}.`;
    if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return `${where} cannot be reached from here (${code}). Check the address and firewalls, or use --no-check.`;
    if (code) return `The connection to ${where} failed (${code}).`;
    return `The connection to ${where} was closed or did not answer in time.`;
  }
  if (/does not offer TLS/.test(err.message)) return `${where} does not offer TLS. Turn TLS on in the database server; Servry requires it.`;
  if (err.message === 'The password is missing' || err.message === 'Password authentication requires TLS' || err.message === 'SCRAM authentication is not possible') {
    return `${err.message}. Give the password with --password-file.`;
  }
  const pg = err.message.startsWith('PostgreSQL error (') ? (err as { code?: string }).code : undefined;
  const my = err.message.startsWith('MySQL error (') ? (err as { code?: number }).code : undefined;
  if (pg === '28P01' || pg === '28000' || my === 1045) return `Wrong user name or password for ${where}.`;
  if (pg === '3D000' || my === 1049) return `The database in the URL does not exist on ${where}. Create it first.`;
  if (pg === '42501' || my === 1044 || my === 1142) return `The user may not create tables in this database. Grant it CREATE (or make it the owner of the database or schema).`;
  if (pg === '53300' || my === 1040) return `${where} has no free connections.`;
  if (pg || my !== undefined) return `The database refused the request (${pg ?? my}).`;
  if (err instanceof MigrationError) return err.message;
  return err.message;
}

function compareVersion(a: number[], b: readonly number[]): number {
  for (let i = 0; i < b.length; i++) if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) - b[i];
  return 0;
}

/** Reads the server version and refuses versions Servry does not support. Returns a description. */
async function checkVersion(store: Store, kind: Family): Promise<string> {
  if (kind === 'sqlite') {
    const row = await store.get('SELECT sqlite_version() AS v');
    return `SQLite ${String(row?.v)} (for trying Servry out only; not for production)`;
  }
  if (kind === 'postgres') {
    const row = await store.get("SELECT current_setting('server_version_num') AS num, current_setting('server_version') AS v");
    const num = Number(row?.num);
    if (!Number.isFinite(num)) throw new SetupError('Cannot read the PostgreSQL version.');
    if (num < MIN_POSTGRES) throw new SetupError(`PostgreSQL ${String(row?.v)} is too old; Servry needs PostgreSQL 14 or newer.`);
    return `PostgreSQL ${String(row?.v)}`;
  }
  const row = await store.get('SELECT VERSION() AS v');
  const v = String(row?.v ?? '');
  if (/mariadb/i.test(v)) throw new SetupError(`MariaDB (${v}) is not supported yet; Servry is tested with MySQL 8.0.17 and newer.`);
  const parts = (/^(\d+)\.(\d+)\.(\d+)/.exec(v) ?? []).slice(1).map(Number);
  if (parts.length !== 3) throw new SetupError('Cannot read the MySQL version.');
  if (compareVersion(parts, MIN_MYSQL) < 0) throw new SetupError(`MySQL ${v} is too old; Servry needs MySQL 8.0.17 or newer.`);
  return `MySQL ${v}`;
}

export interface CheckOptions {
  db: string;
  dbOptions: DbOptions;
  migrate: boolean;
  env: NodeJS.ProcessEnv;
  say: (line: string) => void;
}

/** Connects, checks the version and the permission to create tables, and (with migrate) prepares the tables. */
export async function checkDatabase(o: CheckOptions): Promise<void> {
  const kind = checkDbUrl(o.db);
  let store: Store;
  try {
    store = Store.open(o.db, { ...o.dbOptions, max: 1 });
  } catch (err) {
    throw new SetupError(explain(err, o.db));
  }
  try {
    await store.ping().catch((err: unknown) => {
      throw new SetupError(explain(err, o.db));
    });
    o.say(`✓ Connected${kind === 'sqlite' ? '' : ' over TLS'}`);
    o.say(`✓ ${await checkVersion(store, kind)}`);
    const probe = `servry_setup_probe_${randomBytes(4).toString('hex')}`;
    try {
      await store.exec(`CREATE TABLE ${probe} (id INTEGER)`);
      await store.exec(`DROP TABLE ${probe}`);
    } catch (err) {
      throw new SetupError(explain(err, o.db));
    }
    o.say('✓ May create tables');
  } catch (err) {
    throw err instanceof SetupError ? err : new SetupError(explain(err, o.db));
  } finally {
    await store.close();
  }
  if (!o.migrate) return;
  let modules;
  try {
    modules = await loadModules(o.env.SERVRY_MODULES);
  } catch (err) {
    if (err instanceof ModuleSelectionError) throw new SetupError(err.message);
    throw err;
  }
  const { version } = JSON.parse(readFileSync(resolve(here, '../../../package.json'), 'utf8')) as { version: string };
  try {
    const platform = await createPlatform({ db: o.db, dbOptions: o.dbOptions, modules, version });
    await platform.close();
  } catch (err) {
    throw new SetupError(explain(err, o.db));
  }
  o.say(`✓ Tables created or updated for Servry ${version} (modules: ${modules.map((m) => m.name).join(', ')})`);
}

// ---------------------------------------------------------------------------------------------------------------
// The command

function readSecretFile(path: string, what: string): string {
  try {
    return readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  } catch {
    throw new SetupError(`The ${what} cannot be read`);
  }
}

class Questions {
  private rl: Interface;
  // Reading through the iterator buffers lines, so answers piped in before their question are not lost.
  private lines: AsyncIterator<string>;
  private output: Writable;
  constructor(io: SetupIo) {
    this.rl = createInterface({ input: io.stdin, terminal: false });
    this.lines = this.rl[Symbol.asyncIterator]();
    this.output = io.stdout;
  }
  async ask(question: string, fallback = ''): Promise<string> {
    this.output.write(fallback ? `${question} [${fallback}]: ` : `${question}: `);
    const next = await this.lines.next();
    if (next.done) throw new UsageError('No answer: the input ended. Use --yes with options to run without questions.');
    return next.value.trim() || fallback;
  }
  async choose<T extends string>(question: string, options: [T, string][], fallback: T): Promise<T> {
    const list = options.map(([, label], i) => `  ${i + 1}) ${label}`).join('\n');
    for (;;) {
      const n = Number(await this.ask(`${question}\n${list}\nChoice`, String(options.findIndex(([v]) => v === fallback) + 1)));
      if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1][0];
    }
  }
  async confirm(question: string, fallback: boolean): Promise<boolean> {
    const answer = (await this.ask(`${question} (y/n)`, fallback ? 'y' : 'n')).toLowerCase();
    return answer.startsWith('y') || answer.startsWith('j');
  }
  close() {
    this.rl.close();
  }
}

function buildUrl(family: 'postgres' | 'mysql', host: string, port: number, database: string, user: string, tls: boolean): string {
  const h = isIP(host) === 6 ? `[${host}]` : host;
  const ssl = family === 'postgres' ? `sslmode=${tls ? 'verify-full' : 'disable'}` : `ssl-mode=${tls ? 'verify-identity' : 'disabled'}`;
  return `${family}://${encodeURIComponent(user)}@${h}:${port}/${encodeURIComponent(database)}?${ssl}`;
}

const isLocal = (host: string) => host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));

export async function runSetup(argv: string[], io: SetupIo): Promise<number> {
  const out = (line = '') => io.stdout.write(line + '\n');
  const fail = (message: string, code: number) => {
    io.stderr.write(message + '\n');
    return code;
  };
  let o: Options;
  try {
    o = parseArgs(argv);
  } catch (err) {
    return fail(`${(err as Error).message}\n\n${USAGE}`, 2);
  }
  if (o.help) {
    out(USAGE);
    return 0;
  }
  const abs = (path: string) => resolve(io.cwd, path);
  const q = o.yes ? null : new Questions(io);
  try {
    // 1. Where Servry runs.
    let target = o.target;
    if (!target) {
      if (!q) throw new UsageError('--target is required with --yes');
      target = await q.choose<Target>('Where does Servry run?', [['compose', 'Compose on one machine'], ['helm', 'Kubernetes, with the Helm chart'], ['env', 'Directly with Node or systemd (an environment file)']], 'helm');
    }

    // 2-4. The database, the password and TLS.
    let db = o.dbUrl;
    let caFile = o.caFile ? abs(safePath(o.caFile, 'CA file')) : undefined;
    if (!db) {
      if (!q) throw new UsageError('--db-url is required with --yes');
      const family = await q.choose<'postgres' | 'mysql'>('Which database?', [['postgres', 'PostgreSQL 14 or newer'], ['mysql', 'MySQL 8.0.17 or newer']], 'postgres');
      const host = await q.ask('Host name of the database server');
      if (!host || /[\s/@?#]/.test(host)) throw new UsageError('Give a host name such as db.example.org');
      const port = Number(await q.ask('Port', String(DEFAULT_PORT[family])));
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError('The port must be a number from 1 to 65535');
      const database = await q.ask('Database name', 'servry');
      const user = await q.ask('User name', 'servry');
      let tls = true;
      if (isLocal(host)) tls = !(await q.confirm('The database runs on this machine. Turn TLS off?', false));
      if (tls && !caFile) {
        const ca = await q.ask('CA file, if the server certificate is signed by your own CA (empty: the public CAs)');
        if (ca) caFile = abs(safePath(ca, 'CA file'));
      }
      db = buildUrl(family, host, port, database, user, tls);
      out(`Database URL: ${db}`);
    }
    const kind = checkDbUrl(db);
    if (kind === 'sqlite' && target === 'compose') throw new UsageError('Compose with an existing database needs PostgreSQL or MySQL; SQLite is for trying Servry out only');
    if (kind === 'sqlite' && db !== ':memory:') db = `sqlite:${abs(db.replace(/^sqlite:/, ''))}`;
    if (caFile && !existsSync(caFile)) throw new UsageError('The CA file does not exist');

    const choices: SetupChoices = { target, db, caFile: target === 'helm' ? undefined : caFile };
    let passwordFile = o.passwordFile ? abs(safePath(o.passwordFile, 'password file')) : undefined;
    if (kind !== 'sqlite') {
      if (target === 'helm') {
        let ref = o.passwordSecret;
        if (!ref && q) ref = `${await q.ask('Kubernetes Secret with the password (create it yourself; see below)', 'servry-db')}:${await q.ask('Key in that Secret', 'password')}`;
        choices.passwordSecret = secretRef(ref ?? 'servry-db:password', 'password');
        if (caFile || o.caSecret) choices.caSecret = secretRef(o.caSecret ?? (q && caFile ? await q.ask('Kubernetes Secret for the CA', 'servry-db-ca') : 'servry-db-ca'), 'ca.crt');
      } else {
        if (!passwordFile && q) {
          const answer = await q.ask('File with the database password (only this path is written, not the password)');
          if (answer) passwordFile = abs(safePath(answer, 'password file'));
        }
        if (!passwordFile) throw new UsageError('--password-file is required for this target');
        choices.passwordFile = passwordFile;
      }
    }

    // 5. The check.
    let check = o.check;
    if (check && kind !== 'sqlite' && target === 'helm' && !passwordFile && !io.env.SERVRY_DB_PASSWORD && !io.env.SERVRY_DB_PASSWORD_FILE) {
      if (q) {
        const answer = await q.ask('To check the database from here, a file with the password (empty: skip the check)');
        if (answer) passwordFile = abs(safePath(answer, 'password file'));
      }
      if (!passwordFile) {
        if (!q) throw new UsageError('The check needs the password: give --password-file, or use --no-check');
        check = false;
      }
    }
    if (check && q) check = await q.confirm('Check the database from here now?', true);
    if (check) {
      const dbOptions: DbOptions = {};
      if (kind !== 'sqlite') {
        if (passwordFile) dbOptions.password = readSecretFile(passwordFile, 'password file');
        else if (io.env.SERVRY_DB_PASSWORD !== undefined) dbOptions.password = io.env.SERVRY_DB_PASSWORD;
        else if (io.env.SERVRY_DB_PASSWORD_FILE) dbOptions.password = readSecretFile(io.env.SERVRY_DB_PASSWORD_FILE, 'SERVRY_DB_PASSWORD_FILE');
        if (caFile) dbOptions.ca = readSecretFile(caFile, 'CA file');
      }
      let migrate = o.migrate;
      if (migrate && q) migrate = await q.confirm("Create or update Servry's tables now?", true);
      out('Checking the database…');
      await checkDatabase({ db, dbOptions, migrate, env: io.env, say: (line) => out(`  ${line}`) });
      if (!migrate) out('  Servry creates its tables at its first start.');
    } else {
      out('The database was not checked; Servry checks it and creates its tables at its first start.');
    }

    // The output.
    let output = abs(o.output ?? (q ? await q.ask('Write the configuration to', DEFAULT_OUTPUT[target]) : DEFAULT_OUTPUT[target]));
    if (existsSync(output) && !o.force) {
      if (!q || !(await q.confirm(`${output} exists. Overwrite it?`, false))) throw new UsageError(`${output} exists; use --force to overwrite it`);
    }
    writeFileSync(output, render(choices), { mode: 0o644 });
    out(`Written: ${output}`);
    out();
    for (const line of nextSteps(choices, output)) out(line);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) return fail(err.message, 2);
    if (err instanceof SetupError) return fail(`✗ ${err.message}`, 1);
    throw err;
  } finally {
    q?.close();
  }
}

function nextSteps(c: SetupChoices, output: string): string[] {
  if (c.target === 'helm') {
    if (!c.passwordSecret) return ['Next: helm install servry oci://ghcr.io/servry/charts/servry -f ' + output];
    const lines = ['Next, in the namespace where Servry runs:', `  kubectl create secret generic ${c.passwordSecret.name} --from-file=${c.passwordSecret.key}=<file with the password>`];
    if (c.caSecret) lines.push(`  kubectl create secret generic ${c.caSecret.name} --from-file=${c.caSecret.key}=<CA file>`);
    lines.push(`  helm install servry oci://ghcr.io/servry/charts/servry -f ${output}`);
    return lines;
  }
  if (c.target === 'compose') {
    const lines = ['Next, in the directory with compose.connector.yaml and this .env:', '  docker compose up -d'];
    if (c.passwordFile && !worldReadable(c.passwordFile)) {
      lines.push('Note: the container runs as user 1000 and reads the password file through a bind mount. If it cannot read', '  the file, make it readable for that user (for example chown 1000 on the file).');
    }
    return lines;
  }
  return [`Next: node --env-file=${output} apps/server/src/main.ts`];
}

function worldReadable(path: string): boolean {
  try {
    const s = statSync(path);
    return (s.mode & 0o004) !== 0 || s.uid === 1000;
  } catch {
    return false;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runSetup(process.argv.slice(2), { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, env: process.env, cwd: process.cwd() });
}
