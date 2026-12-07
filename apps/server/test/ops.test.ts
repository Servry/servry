// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createOpsServer, createServer } from '@servry/core';
import { OPEN_STATUSES } from '@servry/case-management';
import { createPlatform } from '../src/app.ts';
import { testDb, testDbEnv } from '../../../packages/core/test/helpers/db.ts';

const clock = () => new Date('2026-11-30T10:00:00Z');

async function listen(t: { after: (fn: () => void) => void }, server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Value of one series from Prometheus text, or null. */
function sample(text: string, series: string): number | null {
  const line = text.split('\n').find((l) => l.startsWith(series + ' '));
  return line ? Number(line.slice(series.length + 1)) : null;
}

test('Operations port: healthz, readyz (also during shutdown) and metrics per route', async (t) => {
  const p = await createPlatform({ ...(await testDb()), clock });
  await p.seed();
  let ready = true;
  const api = await listen(t, createServer(p, { dev: true }));
  const ops = await listen(t, createOpsServer(p, { ready: () => ready }));

  const anne = { headers: { 'x-servry-user': 'u-anne' } };
  assert.equal((await fetch(`${api}/api/t/case`, anne)).status, 200);
  assert.equal((await fetch(`${api}/api/t/case/case-1`, anne)).status, 200);
  assert.equal((await fetch(`${api}/api/t/case/does-not-exist`, anne)).status, 404);
  assert.equal((await fetch(`${api}/api/onbekend`)).status, 404);

  const health = await fetch(`${ops}/healthz`);
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'ok\n');
  assert.equal((await fetch(`${ops}/readyz`)).status, 200);

  const res = await fetch(`${ops}/metrics`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^text\/plain; version=0\.0\.4/);
  const text = await res.text();
  // The route label is the pattern, not the path: ids do not end up in the labels.
  assert.equal(sample(text, 'servry_http_requests_total{method="GET",route="/api/t/:table",status="200"}'), 1);
  assert.equal(sample(text, 'servry_http_requests_total{method="GET",route="/api/t/:table/:id",status="200"}'), 1);
  assert.equal(sample(text, 'servry_http_requests_total{method="GET",route="/api/t/:table/:id",status="404"}'), 1);
  assert.equal(sample(text, 'servry_http_requests_total{method="GET",route="unmatched",status="404"}'), 1);
  assert.ok(!text.includes('case-1'), 'no record id in the metrics');
  assert.equal(sample(text, 'servry_http_request_duration_seconds_count{method="GET",route="/api/t/:table"}'), 1);
  assert.equal(sample(text, 'servry_module_info{module="case-management",version="0.1.0"}'), 1);
  assert.ok((sample(text, 'process_resident_memory_bytes') ?? 0) > 0);

  ready = false;
  assert.equal((await fetch(`${ops}/readyz`)).status, 503, 'no longer ready during shutdown');
  assert.equal((await fetch(`${ops}/healthz`)).status, 200, 'but still alive');
  assert.equal((await fetch(`${ops}/metrics`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${ops}/elders`)).status, 404);
});

test('Case metrics match the SLA status that the UI shows per case', async () => {
  const p = await createPlatform({ ...(await testDb()), clock });
  await p.seed();
  const text = (await p.metrics.render());
  const anne = (await p.subjectFor('u-anne'))!;
  const rows = (await p.records.list(anne, 'case', { limit: 200 })).rows;
  const open = rows.filter((r) => OPEN_STATUSES.includes(String(r.status)));

  const openTotal = text
    .split('\n')
    .filter((l) => l.startsWith('servry_cases_open{'))
    .reduce((sum, l) => sum + Number(l.split(' ').pop()), 0);
  assert.equal(openTotal, open.length);

  const breached = (kind: 'response_sla' | 'resolution_sla') => open.filter((r) => (r[kind] as { status: string }).status === 'breached').length;
  assert.equal(sample(text, 'servry_cases_sla_breached{sla="response"}'), breached('response_sla'));
  assert.equal(sample(text, 'servry_cases_sla_breached{sla="resolution"}'), breached('resolution_sla'));
  assert.ok(breached('response_sla') + breached('resolution_sla') > 0, 'the sample data contains breached SLAs, so the comparison means something');
});

test('The admin command creates the first administrator with an API token', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = await testDbEnv(dir);
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), '../src/cli.ts');
  const out = execFileSync(process.execPath, [cli, 'create-admin', '--name', 'First Admin', '--email', 'Admin@Example.test'], {
    env: { ...process.env, ...target.env },
    encoding: 'utf8',
  });
  const token = /API token[^:]*: (servry_\S+)/.exec(out)?.[1];
  assert.ok(token, 'the token is in the output');

  const p = await createPlatform({ db: target.db, dbOptions: target.dbOptions });
  const s = await p.subjectForToken(token!);
  assert.ok(s?.roles.includes('admin'));
  assert.equal(s?.attrs.email, 'admin@example.test');
  await p.close();

  assert.throws(
    () => execFileSync(process.execPath, [cli, 'create-admin', '--name', 'Another one', '--email', 'admin@example.test'], { env: { ...process.env, ...target.env }, stdio: 'pipe' }),
    /already exists/,
  );

  // A lost token: create-token issues a new one for the administrator, and the old one stops working.
  const again = execFileSync(process.execPath, [cli, 'create-token', '--email', 'ADMIN@example.test'], { env: { ...process.env, ...target.env }, encoding: 'utf8' });
  const fresh = /API token[^:]*: (servry_\S+)/.exec(again)?.[1];
  assert.ok(fresh && fresh !== token, 'a new token is printed');
  const p2 = await createPlatform({ db: target.db, dbOptions: target.dbOptions });
  assert.ok((await p2.subjectForToken(fresh!))?.roles.includes('admin'));
  assert.equal(await p2.subjectForToken(token!), null, 'the previous token no longer works');
  await p2.close();

  assert.throws(
    () => execFileSync(process.execPath, [cli, 'create-token', '--email', 'nobody@example.test'], { env: { ...process.env, ...target.env }, stdio: 'pipe' }),
    /No active administrator/,
  );
});

test('The demo stays on in-memory SQLite, whatever database settings the shell passes on', async (t) => {
  const { spawn } = await import('node:child_process');
  const { existsSync, readFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'servry-demo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const script = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts.demo;
  const inherited = join(dir, 'inherited.db');
  const child = spawn('sh', ['-c', script], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
      SERVRY_DB_URL: inherited,
      SERVRY_DB: join(dir, 'other.db'),
      SERVRY_DB_PASSWORD_FILE: join(dir, 'missing'),
      PORT: '0',
      SERVRY_OPS_PORT: 'off',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group, so the shell and the server it starts stop together.
    detached: true,
  });
  t.after(() => {
    try {
      process.kill(-child.pid!, 'SIGKILL');
    } catch {
      // Already gone.
    }
  });
  let output = '';
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`demo did not start:\n${output}`)), 20000);
    const read = (b: Buffer) => {
      output += b.toString();
      if (output.includes('Sample data loaded') && /is running at/.test(output)) {
        clearTimeout(timer);
        done();
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`demo exited with ${code}:\n${output}`));
    });
  });
  assert.equal(existsSync(inherited), false, 'no database file from SERVRY_DB_URL');
  assert.equal(existsSync(join(dir, 'other.db')), false, 'no database file from SERVRY_DB');
});
