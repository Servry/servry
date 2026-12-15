// SPDX-License-Identifier: AGPL-3.0-or-later
// End-to-end journey: one customer issue from report to resolution, against the real server process.
//
// Unlike the other tests, this one does not build a Platform in the test. It starts `apps/server/src/main.ts` as a
// separate process, configured only through environment variables as an operator would (a SQLite file, sample data,
// CloudEvents to an HTTP receiver, the operations port), creates the first administrator with the CLI, and from then
// on talks to Servry only through its public interfaces: the REST API, TM Forum TMF621, MCP, CloudEvents and
// /metrics. Every actor signs in with its own API token, so every step runs through the access-control model.
//
// The journey:
//   1. a customer reports an issue through TMF621 (what a portal or another system would call);
//   2. the change arrives as a CloudEvent at an external receiver (standing in for n8n, Temporal, Flowable, ...);
//   3. a service desk agent picks the case up through the REST API, and the SLA clock runs;
//   4. an AI agent reads the case and adds an internal note through MCP, marked as an agent;
//   5. an external workflow, signed in with its own token, resolves the case through the REST API;
//   6. the customer sees the resolution through TMF621 and the REST API, but not the internal note;
//   7. a customer of another organisation sees none of it;
//   8. the history, the events and the metrics tell the same story.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MCP_VERSION } from '@servry/core';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TMF621 = '/tmf-api/troubleTicket/v5/troubleTicket';

type CloudEvent = { specversion: string; id: string; type: string; source: string; subject?: string; data: any };

/** A free TCP port on the loopback interface. */
async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/** An external CloudEvents receiver (HTTP binding, structured mode), as a Knative Broker or an n8n webhook would be. */
async function receiver(): Promise<{ url: string; events: CloudEvent[]; contentTypes: string[]; server: Server }> {
  const events: CloudEvent[] = [];
  const contentTypes: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      contentTypes.push(String(req.headers['content-type']));
      events.push(JSON.parse(body));
      res.writeHead(202).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/events`, events, contentTypes, server };
}

async function until<T>(what: string, fn: () => Promise<T | undefined> | T | undefined, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined && v !== false) return v as T;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

test('end-to-end: a customer issue from report to resolution, through REST, TMF621, MCP and CloudEvents', { timeout: 120_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'servry-e2e-'));
  const sink = await receiver();
  const port = await freePort();
  const opsPort = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: dir,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    SERVRY_OPS_PORT: String(opsPort),
    SERVRY_DB: join(dir, 'servry.db'),
    SERVRY_SEED: '1',
    SERVRY_EVENTS_SINK: sink.url,
    SERVRY_EVENTS_SOURCE: 'urn:servry:e2e',
    SERVRY_LOG_LEVEL: 'warn',
  };

  let output = '';
  const server: ChildProcess = spawn(process.execPath, ['apps/server/src/main.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout!.on('data', (c) => (output += c));
  server.stderr!.on('data', (c) => (output += c));
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = new Promise((r) => server.once('exit', r));
      server.kill('SIGTERM');
      await exited;
    }
    sink.server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const ops = `http://127.0.0.1:${opsPort}`;
  try {
    await until('the server to become ready', async () => {
      if (server.exitCode !== null) throw new Error(`the server stopped (${server.exitCode})`);
      const r = await fetch(`${ops}/readyz`).catch(() => null);
      return r?.status === 200 ? true : undefined;
    });
  } catch (err) {
    throw new Error(`${(err as Error).message}\n${output}`);
  }

  // The first administrator, created with the CLI against the same database while the server runs.
  const created = await run(process.execPath, ['apps/server/src/cli.ts', 'create-admin', '--name', 'E2E Admin', '--email', 'e2e-admin@example.test'], { cwd: ROOT, env });
  const adminToken = /servry_[A-Za-z0-9_-]+/.exec(created.stdout)?.[0];
  assert.ok(adminToken, 'create-admin prints a token');

  const call = async (token: string | null, method: string, path: string, body?: unknown, type = 'application/json') => {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = type;
    const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, json };
  };
  const ok = async (token: string, method: string, path: string, body?: unknown, type?: string) => {
    const r = await call(token, method, path, body, type);
    assert.ok(r.status >= 200 && r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  };

  assert.equal((await call(null, 'GET', '/api/me')).status, 401, 'nothing without a token');

  // Users for the two non-human actors, created by the administrator through the REST API. The AI agent is marked as
  // an agent; the workflow user stands in for an external workflow engine. Both get only the role `agent` and the
  // first-line group, like a colleague would.
  const assistantId = String((await ok(adminToken, 'POST', '/api/t/user', { name: 'Triage assistant', email: 'assistant@example.test', kind: 'staff', roles: ['agent'], actor_type: 'agent' })).id);
  const workflowId = String((await ok(adminToken, 'POST', '/api/t/user', { name: 'Workflow engine', email: 'workflow@example.test', kind: 'staff', roles: ['agent'] })).id);
  for (const user of [assistantId, workflowId]) await ok(adminToken, 'POST', '/api/t/group_member', { group: 'g-support', user });

  const token = async (user: string) => (await ok(adminToken, 'POST', `/api/users/${user}/token`)).token as string;
  const customer = await token('u-pieter'); // Bouwgroep Noord, Zwolle
  const otherCustomer = await token('u-eva'); // Zorggroep Oost
  const agent = await token('u-fatima'); // service desk, Support NL
  const assistant = await token(assistantId);
  const workflow = await token(workflowId);

  // 1. The customer reports an issue through TM Forum TMF621.
  const ticket = await ok(customer, 'POST', TMF621, {
    description: 'Site office cannot print\nThe printer in the site office shows offline since this morning.',
    severity: 'Major',
    ticketType: 'incident',
  });
  assert.equal(ticket.name, 'Site office cannot print');
  const found = await ok(agent, 'GET', `/api/t/case?${new URLSearchParams({ filter: JSON.stringify({ number: ticket.id }) })}`);
  assert.equal(found.rows.length, 1, 'the TMF621 ticket is a case in Servry');
  const caseId = String(found.rows[0].id);
  assert.equal(found.rows[0].contact, 'c-pieter');
  assert.equal(found.rows[0].status, 'new');

  // 2. The change arrives at the external receiver as a CloudEvent.
  const createdEvent = await until('io.servry.case.created', () => sink.events.find((e) => e.type === 'io.servry.case.created' && e.subject === `case/${caseId}`));
  assert.equal(createdEvent.specversion, '1.0');
  assert.equal(createdEvent.source, 'urn:servry:e2e');
  assert.equal(createdEvent.data.actor, 'u-pieter');
  assert.ok(sink.contentTypes.every((c) => c.startsWith('application/cloudevents+json')));

  // 3. The agent finds it in the work list and picks it up; the SLA clock is running.
  const work = await ok(agent, 'GET', '/api/work?view=unassigned&limit=200');
  assert.ok(JSON.stringify(work).includes(caseId), 'the new case is in the work list');
  const picked = await ok(agent, 'PATCH', `/api/t/case/${caseId}`, { assignment_group: 'g-support', assigned_to: 'u-fatima', status: 'in_progress' });
  assert.equal(picked.status, 'in_progress');
  const withSla = await ok(agent, 'GET', `/api/t/case/${caseId}`);
  assert.ok(withSla.sla_policy, 'an SLA policy applies');
  assert.ok(withSla.resolution_sla && typeof withSla.resolution_sla === 'object', 'the resolution SLA is computed');

  // 4. The AI agent looks the case up and adds an internal note through MCP.
  let rpcId = 0;
  const mcp = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${assistant}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MCP_VERSION,
        'mcp-method': 'tools/call',
        'mcp-name': name,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++rpcId,
        method: 'tools/call',
        params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_VERSION, 'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '1' } } },
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.ok(!body.error && !body.result.isError, `${name}: ${JSON.stringify(body)}`);
    return body.result.structuredContent;
  };
  const read = await mcp('get_record', { table: 'case', id: caseId });
  assert.equal(read.subject, 'Site office cannot print');
  const note = await mcp('create_record', { table: 'case_note', fields: { case: caseId, kind: 'work_note', body: 'Likely the print spooler after last night\'s update. Suggest restarting it.' } });

  // 5. The external workflow resolves the case with its own token.
  assert.equal((await call(workflow, 'PATCH', `/api/t/case/${caseId}`, { status: 'resolved' })).status, 400, 'resolving needs resolution notes');
  const resolved = await ok(workflow, 'PATCH', `/api/t/case/${caseId}`, { status: 'resolved', resolution_notes: 'Print spooler restarted; test page printed.' });
  assert.equal(resolved.status, 'resolved');
  await ok(workflow, 'POST', '/api/t/case_note', { case: caseId, kind: 'comment', body: 'Your printer works again. Please confirm.' });

  // 6. The customer sees the resolution, and the reply, but not the internal note.
  const tmf = await ok(customer, 'GET', `${TMF621}/${ticket.id}`);
  assert.equal(tmf.status, 'resolved');
  const own = await ok(customer, 'GET', `/api/t/case/${caseId}`);
  assert.equal(own.status, 'resolved');
  assert.ok(!('assignment_group' in own), 'internal fields stay internal');
  const notes = await ok(customer, 'GET', `/api/t/case_note?${new URLSearchParams({ filter: JSON.stringify({ case: caseId }) })}`);
  assert.deepEqual(notes.rows.map((n: any) => n.kind), ['comment'], 'only the reply, not the internal note');

  // 7. A customer of another organisation sees nothing, through any interface.
  assert.equal((await call(otherCustomer, 'GET', `/api/t/case/${caseId}`)).status, 404);
  assert.equal((await call(otherCustomer, 'GET', `${TMF621}/${ticket.id}`)).status, 404);
  assert.equal((await call(otherCustomer, 'PATCH', `/api/t/case/${caseId}`, { status: 'closed' })).status, 404);

  // 8a. The history shows who did what, and through which interface.
  const timeline = await ok(agent, 'GET', `/api/t/case/${caseId}/timeline`);
  const text = JSON.stringify(timeline);
  for (const who of ['u-pieter', 'u-fatima', workflowId]) assert.ok(text.includes(who), `${who} is in the timeline`);
  const noteHistory = await ok(agent, 'GET', `/api/t/case_note/${note.id}/timeline`);
  const noteCreated = noteHistory.find((e: any) => e.kind === 'created');
  assert.equal(noteCreated.data.via, 'mcp', 'the note is marked as made through MCP');
  assert.equal(noteCreated.data.actor_type, 'agent', 'and as made by an AI agent');

  // 8b. The events tell the same story, in order, with the AI agent marked as an agent.
  const statusEvents = await until('the resolved status event', () => {
    const list = sink.events.filter((e) => e.type === 'io.servry.case.status_changed' && e.subject === `case/${caseId}`);
    return list.some((e) => e.data.to === 'resolved') ? list : undefined;
  });
  assert.deepEqual(statusEvents.map((e) => e.data.to), ['in_progress', 'resolved']);
  const noteEvent = await until('the note event from the AI agent', () => sink.events.find((e) => e.type === 'io.servry.case_note.created' && e.data.actor === assistantId));
  assert.equal(noteEvent.data.actor_type, 'agent');
  assert.equal(new Set(sink.events.map((e) => e.id)).size, sink.events.length, 'every event is delivered once');

  // 8c. The metrics count the work.
  const metrics = await (await fetch(`${ops}/metrics`)).text();
  assert.match(metrics, /^servry_/m, 'Prometheus metrics are exposed');
});
