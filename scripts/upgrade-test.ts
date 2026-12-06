// SPDX-License-Identifier: AGPL-3.0-or-later
// Upgrade test (T29): proves that the current code upgrades a database of a previous release without manual steps.
//
//   node scripts/upgrade-test.ts <previous-tag-or-commit> [--keep]
//
// 1. Checks out the previous release in a temporary git worktree and links its workspaces (npm ci, offline).
// 2. Starts it on a fresh database with demo data and a local CloudEvents sink, makes changes through the REST
//    API, leaves one event undelivered in the outbox, and takes a snapshot through the REST API of what every
//    demo user can read: records, the SLA state of cases and every case timeline.
// 3. Stops it and starts the current code on the same database.
// 4. Checks through the REST API that every user reads the same records with the same values (new fields may be
//    added), that SLA state and timelines are intact, that the pending event is delivered and that new changes
//    still produce events (the outbox continues), and that `migrate-status` reports the database as up to date.
//
// Database: SQLite in the temporary directory. With SERVRY_DB_URL set (plus SERVRY_DB_PASSWORD and so on, as for
// the server), both versions use that database instead; it must be empty and disposable, and the previous release
// must support it (PostgreSQL and MySQL from T04, commit e1810fc, on).
//
// Run from the repository root after `npm ci`, with the full git history (in CI: actions/checkout with
// fetch-depth: 0). Exit code 0 when the upgrade works, 1 when it does not, 2 on a usage error. Until the first
// release, the baseline is commit cb0c014 on main. Uses demo data only; it never touches a real installation.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const ref = args.find((a) => !a.startsWith('--'));

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: node scripts/upgrade-test.ts <previous-tag-or-commit> [--keep]');
  process.exit(2);
}

if (!ref || !/^[A-Za-z0-9][A-Za-z0-9._/+-]*$/.test(ref)) usage(ref ? `Not a tag or commit: ${ref}` : undefined);

const step = (text: string) => console.log(`\n▶ ${text}`);
const failures: string[] = [];
function check(ok: boolean, what: string): void {
  if (ok) console.log(`  ✓ ${what}`);
  else {
    console.log(`  ✗ ${what}`);
    failures.push(what);
  }
}

function git(...a: string[]): string {
  const r = spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP helpers (node:http, so that no proxy settings of the environment interfere with local traffic)

interface Reply {
  status: number;
  body: unknown;
}

function call(port: number, method: string, path: string, user?: string, body?: unknown): Promise<Reply> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          accept: 'application/json',
          ...(user ? { 'x-servry-user': user } : {}),
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = text;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            // Not JSON; keep the text.
          }
          done({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on('error', fail);
    req.setTimeout(30_000, () => req.destroy(new Error(`${method} ${path} timed out`)));
    req.end(payload);
  });
}

async function api<T>(port: number, method: string, path: string, user?: string, body?: unknown): Promise<T> {
  const r = await call(port, method, path, user, body);
  if (r.status >= 300) throw new Error(`${method} ${path} as ${user ?? 'anonymous'} returned ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body as T;
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((done) => s.listen(0, '127.0.0.1', done));
  const { port } = s.address() as AddressInfo;
  await new Promise((done) => s.close(done));
  return port;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until(what: string, fn: () => boolean | Promise<boolean>, timeoutMs = 30_000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(200);
  }
  console.log(`  (gave up waiting: ${what})`);
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// CloudEvents sink: accepts or refuses deliveries, and keeps what it accepted.

interface CloudEvent {
  id: string;
  type: string;
  subject?: string;
  data?: unknown;
}

class Sink {
  accepting = true;
  accepted: CloudEvent[] = [];
  refused: CloudEvent[] = [];
  private server: Server;
  port = 0;

  constructor() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        let events: CloudEvent[] = [];
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as CloudEvent | CloudEvent[];
          events = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
          res.writeHead(400).end();
          return;
        }
        (this.accepting ? this.accepted : this.refused).push(...events);
        res.writeHead(this.accepting ? 202 : 503).end();
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done));
    this.port = (this.server.address() as AddressInfo).port;
  }

  stop(): Promise<void> {
    return new Promise((done) => this.server.close(() => done()));
  }

  has(list: CloudEvent[], marker: string): boolean {
    return list.some((e) => JSON.stringify(e).includes(marker));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Servers

interface Running {
  child: ChildProcess;
  output: string[];
  exit: Promise<number | null>;
}

function baseEnv(dbDir: string, port: number, opsPort: number, sinkPort: number): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    // Start from a clean Servry and OpenTelemetry configuration, except for the database the caller chose.
    if (v === undefined || k.startsWith('OTEL_') || (k.startsWith('SERVRY_') && !k.startsWith('SERVRY_DB'))) continue;
    env[k] = v;
  }
  if (!env.SERVRY_DB_URL) env.SERVRY_DB = join(dbDir, 'servry.db');
  return {
    ...env,
    NODE_ENV: 'test',
    SERVRY_DEV: '1',
    HOST: '127.0.0.1',
    PORT: String(port),
    SERVRY_OPS_PORT: String(opsPort),
    SERVRY_OPS_HOST: '127.0.0.1',
    SERVRY_EVENTS_SINK: `http://127.0.0.1:${sinkPort}/events`,
    SERVRY_EVENTS_KIND: 'http',
    SERVRY_LOG_LEVEL: 'warn',
    OTEL_SDK_DISABLED: 'true',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
}

async function startServer(cwd: string, env: Record<string, string>, opsPort: number, label: string): Promise<Running> {
  const child = spawn(process.execPath, ['apps/server/src/main.ts'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const output: string[] = [];
  child.stdout!.on('data', (c: Buffer) => output.push(c.toString('utf8')));
  child.stderr!.on('data', (c: Buffer) => output.push(c.toString('utf8')));
  const exit = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));
  let exited = false;
  void exit.then(() => (exited = true));
  const ready = await until(
    `${label} ready`,
    async () => {
      if (exited) return true;
      const r = await call(opsPort, 'GET', '/readyz').catch(() => null);
      return r?.status === 200;
    },
    60_000,
  );
  if (exited || !ready) {
    child.kill('SIGKILL');
    throw new Error(`${label} did not start:\n${output.join('').slice(-4000)}`);
  }
  return { child, output, exit };
}

async function stopServer(s: Running, label: string): Promise<void> {
  s.child.kill('SIGTERM');
  const timer = setTimeout(() => s.child.kill('SIGKILL'), 30_000);
  const code = await s.exit;
  clearTimeout(timer);
  check(code === 0, `${label} stopped cleanly (exit code ${code})`);
}

// ---------------------------------------------------------------------------------------------------------------
// Snapshot of what every user reads through the REST API

interface DevUser {
  id: string;
  name: string;
  kind: string;
  roles: string[];
}

interface TableMeta {
  fields: { name: string }[];
  computed?: { name: string }[];
  [access: string]: unknown;
}

type Row = Record<string, unknown>;

interface UserView {
  access: Record<string, unknown>;
  fields: Record<string, string[]>;
  tables: Record<string, Row[]>;
  timelines: Record<string, unknown[]>;
}

const SLA_KEYS = ['due', 'target_minutes'];

async function snapshot(port: number, users: DevUser[]): Promise<Map<string, UserView>> {
  const out = new Map<string, UserView>();
  for (const u of users) {
    const meta = await api<{ tables: Record<string, TableMeta> }>(port, 'GET', '/api/meta', u.id);
    const view: UserView = { access: {}, fields: {}, tables: {}, timelines: {} };
    for (const [name, t] of Object.entries(meta.tables)) {
      // Everything but access is a description of the table (task: the work-item mapping since T17), not access.
      const { fields, computed, name: _n, label: _l, module: _m, display: _d, search: _s, task: _t, ...access } = t;
      view.access[name] = access;
      const stored = fields.map((f) => f.name);
      view.fields[name] = stored;
      const rows: Row[] = [];
      for (let offset = 0; ; offset += 200) {
        const page = await api<{ rows: Row[]; total: number }>(port, 'GET', `/api/t/${name}?sort=id&order=asc&limit=200&offset=${offset}`, u.id);
        for (const r of page.rows) {
          const row: Row = {};
          for (const f of stored) if (f in r) row[f] = r[f];
          // Computed SLA state: the stable part (deadline and target), not the time-dependent remainder.
          for (const c of computed ?? []) {
            const v = r[c.name];
            if (v && typeof v === 'object') row[c.name] = Object.fromEntries(SLA_KEYS.map((k) => [k, (v as Row)[k] ?? null]));
          }
          rows.push(row);
        }
        if (page.rows.length < 200) break;
      }
      view.tables[name] = rows;
    }
    for (const c of view.tables.case ?? []) {
      view.timelines[String(c.id)] = await api<unknown[]>(port, 'GET', `/api/t/case/${encodeURIComponent(String(c.id))}/timeline`, u.id);
    }
    out.set(u.id, view);
  }
  return out;
}

/**
 * A table's access with the names of fields that the new code added left out of every list (readable, writable and
 * so on): a new field may appear, but access to the fields that existed before must stay the same.
 */
function withoutNewFields(access: unknown, oldFields: string[], newFields: string[]): unknown {
  if (!access || typeof access !== 'object') return access;
  const added = new Set(newFields.filter((f) => !oldFields.includes(f)));
  if (!added.size) return access;
  return Object.fromEntries(
    Object.entries(access as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x) => !(typeof x === 'string' && added.has(x))) : v]),
  );
}

function compare(before: Map<string, UserView>, after: Map<string, UserView>): void {
  let rows = 0;
  let timelines = 0;
  for (const [user, old] of before) {
    const now = after.get(user);
    if (!now) {
      check(false, `user ${user} still exists`);
      continue;
    }
    for (const [table, access] of Object.entries(old.access)) {
      if (!isDeepStrictEqual(withoutNewFields(now.access[table], old.fields[table] ?? [], now.fields[table] ?? []), access)) {
        check(false, `user ${user} has the same access to table ${table}`);
      }
    }
    for (const [table, oldRows] of Object.entries(old.tables)) {
      const newRows = new Map((now.tables[table] ?? []).map((r) => [String(r.id), r]));
      const oldIds = oldRows.map((r) => String(r.id)).sort();
      const newIds = [...newRows.keys()].sort();
      if (!isDeepStrictEqual(oldIds, newIds)) {
        check(false, `user ${user} reads the same ${table} records (before ${oldIds.length}, after ${newIds.length})`);
        continue;
      }
      for (const r of oldRows) {
        const n = newRows.get(String(r.id))!;
        for (const [k, v] of Object.entries(r)) {
          if (!isDeepStrictEqual(n[k], v)) check(false, `user ${user}: ${table} ${String(r.id)} field ${k} is unchanged (${JSON.stringify(v)} → ${JSON.stringify(n[k])})`);
        }
        rows++;
      }
    }
    for (const [id, entries] of Object.entries(old.timelines)) {
      const n = now.timelines[id] ?? [];
      if (!isDeepStrictEqual(n.slice(0, entries.length), entries)) check(false, `user ${user}: timeline of case ${id} is intact`);
      timelines++;
    }
  }
  check(rows > 0 && timelines > 0, `${before.size} users read the same ${rows} records, SLA state and ${timelines} case timelines`);
}

// ---------------------------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  if (!existsSync(join(root, 'node_modules', '@servry', 'core'))) usage('Run npm ci in the repository first.');
  const previous = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  const current = git('rev-parse', 'HEAD');
  console.log(`Upgrade test: ${ref} (${previous.slice(0, 12)}) → working tree at ${current.slice(0, 12)}`);
  console.log(`Database: ${process.env.SERVRY_DB_URL ? 'SERVRY_DB_URL' : 'SQLite (temporary file)'}`);

  const tmp = mkdtempSync(join(tmpdir(), 'servry-upgrade-'));
  const worktree = join(tmp, 'previous');
  const sink = new Sink();
  let running: Running | undefined;
  try {
    step(`Check out ${ref} in a temporary worktree`);
    git('worktree', 'add', '--detach', worktree, previous);
    const ci = spawnSync('npm', ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: worktree, encoding: 'utf8' });
    if (ci.status !== 0) throw new Error(`npm ci in the worktree failed:\n${ci.stdout}${ci.stderr}`);

    await sink.start();
    const port = await freePort();
    const opsPort = await freePort();
    const env = baseEnv(tmp, port, opsPort, sink.port);

    step(`Start ${ref} on a fresh database with demo data`);
    running = await startServer(worktree, env, opsPort, ref!);
    const users = await api<DevUser[]>(port, 'GET', '/api/dev/users');
    const admin = users.find((u) => u.roles.includes('admin'));
    if (!admin) throw new Error('The demo data has no administrator');
    console.log(`  ${users.length} demo users`);

    await api(port, 'POST', '/api/t/group', admin.id, { name: 'upgrade-test-delivered' });
    check(await until('first event', () => sink.has(sink.accepted, 'upgrade-test-delivered')), 'the previous release delivers events');
    sink.accepting = false;
    await api(port, 'POST', '/api/t/group', admin.id, { name: 'upgrade-test-pending' });
    check(await until('refused delivery', () => sink.has(sink.refused, 'upgrade-test-pending')), 'an event stays pending in the outbox');
    const before = await snapshot(port, users);
    await stopServer(running, ref!);
    running = undefined;

    step('Start the current code on the same database');
    sink.accepting = true;
    running = await startServer(root, env, opsPort, 'current code');
    check(await until('pending event', () => sink.has(sink.accepted, 'upgrade-test-pending')), 'the current code delivers the event left in the outbox');
    const after = await snapshot(port, await api<DevUser[]>(port, 'GET', '/api/dev/users'));
    compare(before, after);
    await api(port, 'POST', '/api/t/group', admin.id, { name: 'upgrade-test-after' });
    check(await until('new event', () => sink.has(sink.accepted, 'upgrade-test-after')), 'new changes produce events after the upgrade');
    const ids = sink.accepted.map((e) => e.id);
    check(new Set(ids).size === ids.length, `no event was delivered twice (${ids.length} delivered)`);
    await stopServer(running, 'current code');
    running = undefined;

    step('migrate-status of the current code');
    const status = spawnSync(process.execPath, ['apps/server/src/main.ts', 'migrate-status'], { cwd: root, env, encoding: 'utf8' });
    console.log(status.stdout.replace(/^/gm, '  | ').trimEnd());
    check(status.status === 0 && /Servry can start; the database is up to date\./.test(status.stdout), 'migrate-status reports the database as up to date');
  } finally {
    if (running) {
      running.child.kill('SIGKILL');
      if (failures.length) console.log(running.output.join('').slice(-4000));
    }
    await sink.stop();
    if (keep) console.log(`\nKept ${tmp} (worktree: git worktree remove --force ${worktree})`);
    else {
      spawnSync('git', ['worktree', 'remove', '--force', worktree], { cwd: root });
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}

try {
  await main();
} catch (err) {
  failures.push(err instanceof Error ? err.message : String(err));
  console.error(`\n${failures.at(-1)}`);
}
if (failures.length) {
  console.error(`\nUpgrade test FAILED (${failures.length} problem(s)).`);
  process.exit(1);
}
console.log('\nUpgrade test passed.');
