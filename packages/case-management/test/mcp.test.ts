// SPDX-License-Identifier: AGPL-3.0-or-later
// MCP server (T24): the protocol over Streamable HTTP, both protocol eras, and that an agent works
// under exactly the permissions of its user, with its changes marked `via: mcp` in the timeline.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { MCP_VERSION, Platform, SYSTEM_SUBJECT, checkArguments, coreModule, createServer, mcpTools } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';
import { customerDataModule } from '@servry/customer-data';
import { testDb } from '../../core/test/helpers/db.ts';

const META = 'io.modelcontextprotocol/protocolVersion';

async function setup(t: { after: (fn: () => void) => void }) {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule] });
  await p.seed();
  // A customer without an account: may sign in, but sees no cases at all.
  await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-bot', name: 'Unprivileged agent', kind: 'customer' });
  const tokens = {
    agent: await p.issueToken('u-fatima'),
    nobody: await p.issueToken('u-bot'),
    admin: await p.issueToken('u-anne'),
  };
  const server = createServer(p);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  let n = 0;

  /** A request in the 2026-07-28 form: version in _meta, with the matching headers. */
  const rpc = async (token: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': MCP_VERSION,
      'mcp-method': method,
      ...(method === 'tools/call' ? { 'mcp-name': String(params.name) } : {}),
      ...headers,
    };
    if (token) h.authorization = `Bearer ${token}`;
    const body = { jsonrpc: '2.0', id: ++n, method, params: { ...params, _meta: { [META]: MCP_VERSION, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' } } } };
    const res = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify(body) });
    return { status: res.status, headers: res.headers, json: (await res.json()) as any };
  };
  const call = async (token: string, name: string, args: Record<string, unknown>) => {
    const r = await rpc(token, 'tools/call', { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.result;
  };
  return { p, url, tokens, rpc, call };
}

test('server/discover and tools/list follow 2026-07-28', async (t) => {
  const { rpc, tokens } = await setup(t);
  const d = await rpc(tokens.agent, 'server/discover');
  assert.equal(d.status, 200);
  assert.equal(d.json.result.resultType, 'complete');
  assert.deepEqual(d.json.result.supportedVersions, [MCP_VERSION]);
  assert.deepEqual(d.json.result.capabilities, { tools: { listChanged: false } });
  assert.equal(d.json.result._meta['io.modelcontextprotocol/serverInfo'].name, 'servry');

  const l = await rpc(tokens.agent, 'tools/list');
  assert.equal(l.json.result.resultType, 'complete');
  assert.equal(typeof l.json.result.ttlMs, 'number');
  assert.equal(l.json.result.cacheScope, 'private');
  assert.deepEqual(
    l.json.result.tools.map((x: any) => x.name),
    ['list_tables', 'search_records', 'get_record', 'create_record', 'update_record', 'get_timeline', 'explain_access', 'list_work'],
  );
  for (const tool of l.json.result.tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(tool.description.length > 20);
  }
});

test('the transport checks headers, versions, sign-in and origin', async (t) => {
  const { rpc, url, tokens } = await setup(t);
  // Sign-in is required on every request.
  const anon = await rpc(null, 'tools/list');
  assert.equal(anon.status, 401);
  assert.match(anon.headers.get('www-authenticate') ?? '', /^Bearer/);
  assert.equal((await rpc('servry_not-a-token', 'tools/list')).status, 401);

  const mismatch = await rpc(tokens.agent, 'tools/list', {}, { 'mcp-method': 'tools/call' });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.json.error.code, -32020);
  const name = await rpc(tokens.agent, 'tools/call', { name: 'list_tables', arguments: {} }, { 'mcp-name': 'get_record' });
  assert.equal(name.json.error.code, -32020);
  const b64 = await rpc(tokens.agent, 'tools/call', { name: 'list_tables', arguments: {} }, { 'mcp-name': `=?base64?${Buffer.from('list_tables').toString('base64')}?=` });
  assert.equal(b64.status, 200);
  const version = await rpc(tokens.agent, 'tools/list', {}, { 'mcp-protocol-version': '2025-06-18' });
  assert.equal(version.json.error.code, -32020);

  const future = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.agent}`, 'mcp-protocol-version': '2099-01-01', 'mcp-method': 'tools/list' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [META]: '2099-01-01' } } }),
  });
  assert.equal(future.status, 400);
  const fj = (await future.json()) as any;
  assert.equal(fj.error.code, -32022);
  assert.deepEqual(fj.error.data, { supported: [MCP_VERSION], requested: '2099-01-01' });

  const unknown = await rpc(tokens.agent, 'resources/list');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, -32601);
  assert.equal((await rpc(tokens.agent, 'ping')).json.error.code, -32601);

  const evil = await rpc(tokens.agent, 'tools/list', {}, { origin: 'https://evil.example' });
  assert.equal(evil.status, 403);

  // No server stream and no sessions.
  assert.equal((await fetch(url, { headers: { authorization: `Bearer ${tokens.agent}` } })).status, 405);
  assert.equal((await fetch(url, { method: 'DELETE', headers: { authorization: `Bearer ${tokens.agent}` } })).status, 405);

  const post = (body: string) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.agent}` }, body });
  const notification = await post(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: {} }));
  assert.equal(notification.status, 202);
  const bad = await post('{not json');
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as any).error.code, -32700);
  const batch = await post(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]));
  assert.equal(((await batch.json()) as any).error.code, -32600);
});

test('clients of 2025-11-25 can initialize and use the tools', async (t) => {
  const { url, tokens } = await setup(t);
  const post = async (body: unknown, version?: string) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${tokens.agent}` };
    if (version) headers['mcp-protocol-version'] = version;
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, session: res.headers.get('mcp-session-id'), text: await res.text() };
  };
  const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
  const ij = JSON.parse(init.text);
  assert.equal(ij.result.protocolVersion, '2025-11-25');
  assert.deepEqual(ij.result.capabilities, { tools: { listChanged: false } });
  assert.equal(ij.result.serverInfo.name, 'servry');
  assert.equal(init.session, null);
  const older = await post({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
  assert.equal(JSON.parse(older.text).result.protocolVersion, '2025-11-25');

  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, '2025-11-25')).status, 202);
  assert.deepEqual(JSON.parse((await post({ jsonrpc: '2.0', id: 3, method: 'ping' }, '2025-11-25')).text).result, {});
  const list = JSON.parse((await post({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, '2025-11-25')).text);
  assert.equal(list.result.tools.length, 8);
  assert.equal(list.result.resultType, undefined);
  const called = JSON.parse((await post({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_record', arguments: { table: 'case', id: 'case-1' } } }, '2025-11-25')).text);
  assert.equal(called.result.isError, false);
  assert.equal(called.result.structuredContent.id, 'case-1');
  assert.equal((await post({ jsonrpc: '2.0', id: 6, method: 'tools/list' }, '1999-01-01')).status, 400);
});

test('an agent without permission can read or change nothing', async (t) => {
  const { p, call, tokens } = await setup(t);
  // Tables with conditional policies may be listed, but none of their records match this user.
  for (const table of ['case', 'account', 'contact', 'contract']) {
    const search = await call(tokens.nobody, 'search_records', { table });
    assert.ok(search.isError || search.structuredContent.total === 0, table);
    if (!search.isError) assert.deepEqual(search.structuredContent.rows, []);
  }

  const read = await call(tokens.nobody, 'get_record', { table: 'case', id: 'case-1' });
  assert.equal(read.isError, true);
  assert.match(read.content[0].text, /not found/i);
  assert.equal((await call(tokens.nobody, 'get_timeline', { table: 'case', id: 'case-1' })).isError, true);
  assert.equal((await call(tokens.nobody, 'explain_access', { table: 'case', id: 'case-1' })).isError, true);

  const before = await p.records.load('case', 'case-1');
  const update = await call(tokens.nobody, 'update_record', { table: 'case', id: 'case-1', fields: { subject: 'Taken over' } });
  assert.equal(update.isError, true);
  assert.deepEqual(await p.records.load('case', 'case-1'), before);

  const count = async () => (await p.store.all('SELECT "id" FROM "case"')).length;
  const n = await count();
  const create = await call(tokens.nobody, 'create_record', { table: 'case', fields: { subject: 'Sneaky', description: 'x', account: 'a-bouw-zwolle' } });
  assert.equal(create.isError, true);
  assert.equal(await count(), n);
  // Another user's view is for administrators only.
  assert.equal((await call(tokens.agent, 'explain_access', { table: 'case', id: 'case-1', user: 'u-anne' })).isError, true);
});

test('actions run as the user and are in the timeline with via: mcp', async (t) => {
  const { p, call, tokens } = await setup(t);
  const tables = (await call(tokens.agent, 'list_tables', {})).structuredContent.tables;
  const caseTable = tables.find((x: any) => x.name === 'case');
  assert.ok(caseTable.canCreate);
  assert.ok(caseTable.fields.some((f: any) => f.name === 'subject'));

  const search = await call(tokens.agent, 'search_records', { table: 'case', filter: { id: 'case-1' } });
  assert.equal(search.structuredContent.total, 1);
  assert.deepEqual(JSON.parse(search.content[0].text), search.structuredContent);

  const updated = await call(tokens.agent, 'update_record', { table: 'case', id: 'case-1', fields: { priority: '1' } });
  assert.equal(updated.isError, false, updated.content[0].text);
  assert.equal(updated.structuredContent.priority, '1');

  const timeline = (await call(tokens.agent, 'get_timeline', { table: 'case', id: 'case-1' })).structuredContent.entries;
  const last = timeline.at(-1);
  assert.equal(last.kind, 'updated');
  assert.equal(last.actor, 'u-fatima');
  assert.equal(last.data.via, 'mcp');
  assert.deepEqual(last.data.changes.priority.to, '1');

  // The same change through the REST API is not marked.
  await p.records.update((await p.subjectFor('u-fatima'))!, 'case', 'case-1', { priority: '4' });
  const rest = (await p.records.timeline(SYSTEM_SUBJECT, 'case', 'case-1')).at(-1)!;
  assert.equal(rest.data.via, undefined);

  const explained = await call(tokens.agent, 'explain_access', { table: 'case', id: 'case-1', action: 'update' });
  assert.equal(explained.isError, false);
  assert.equal(typeof explained.structuredContent.allowed, 'boolean');

  const work = await call(tokens.agent, 'list_work', { view: 'mine' });
  assert.equal(work.isError, false);
  assert.ok(Array.isArray(work.structuredContent.items));
});

test('tool input is checked against the schema', async (t) => {
  const { call, rpc, tokens } = await setup(t);
  const cases: Array<[string, Record<string, unknown>, RegExp]> = [
    ['get_record', { table: 'case' }, /arguments\.id is required/],
    ['get_record', { table: 'case', id: 42 }, /arguments\.id must be a string/],
    ['search_records', { table: 'case', limit: 1000 }, /at most 100/],
    ['search_records', { table: 'case', order: 'up' }, /must be one of asc, desc/],
    ['search_records', { table: 'case', drop: true }, /not a known argument/],
    ['create_record', { table: 'case', fields: 'title=x' }, /must be an object/],
  ];
  for (const [name, args, re] of cases) {
    const r = await call(tokens.agent, name, args);
    assert.equal(r.isError, true, name);
    assert.match(r.content[0].text, re);
  }
  // Errors from the record service reach the agent as tool errors it can act on.
  const unknownField = await call(tokens.agent, 'update_record', { table: 'case', id: 'case-1', fields: { nonsense: 1 } });
  assert.equal(unknownField.isError, true);
  assert.match(unknownField.content[0].text, /Unknown field 'nonsense'/);
  const unknownTool = await rpc(tokens.agent, 'tools/call', { name: 'drop_database', arguments: {} });
  assert.equal(unknownTool.json.error.code, -32602);
  // Every published schema is one the checker understands.
  for (const tool of mcpTools()) assert.equal(checkArguments(tool.inputSchema as any, {}) === null || /required/.test(checkArguments(tool.inputSchema as any, {})!), true);
});
