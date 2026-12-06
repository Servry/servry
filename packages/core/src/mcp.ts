// SPDX-License-Identifier: AGPL-3.0-or-later
// MCP server for AI agents (T24): the Model Context Protocol over Streamable HTTP at POST /mcp.
//
// Serves protocol version 2026-07-28, which is stateless (no initialize; each request carries its
// version in _meta and the server must answer server/discover), and also clients of 2025-11-25 and
// earlier that start with initialize. Servry keeps no session either way: every request is signed in
// on its own, and every tool runs as that user through RecordService and the policy engine, exactly
// like the REST API. Writes are marked `via: mcp` in the timeline.
//
// Specification: https://modelcontextprotocol.io/specification/2026-07-28

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Platform, Route } from './platform.ts';
import type { Subject } from './access/compile.ts';
import { ServryError } from './errors.ts';
import { explainRecordAccess } from './access/explain-request.ts';
import { listWork, parseWorkView } from './work.ts';
import { log } from './otel/log.ts';

/** Protocol versions, newest first. */
export const MCP_VERSION = '2026-07-28';
export const MCP_LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';

// JSON-RPC and MCP error codes.
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;

const INSTRUCTIONS =
  'Servry is a service management system. Start with list_tables to see which tables and fields you may use. ' +
  'Every tool acts as the signed-in user and sees only what that user may see; a record you may not read is reported as not found. ' +
  'Use explain_access to find out why an action is or is not allowed.';

type Json = Record<string, unknown>;
type JsonId = string | number | null;

interface Schema {
  type: 'object' | 'string' | 'integer' | 'boolean';
  description?: string;
  properties?: Record<string, Schema | (Json & { description?: string })>;
  required?: string[];
  additionalProperties?: boolean;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Schema;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: boolean };
  run: (p: Platform, s: Subject, args: Json) => Promise<unknown>;
}

const table: Schema = { type: 'string', description: 'Table name, as list_tables shows it, for example "case".', minLength: 1, maxLength: 63 };
const id: Schema = { type: 'string', description: 'Record id.', minLength: 1, maxLength: 200 };
/** Field values: any JSON object; RecordService checks the names, types and permissions. */
const fields = { type: 'object', description: 'Field names and values, for example {"title": "Printer offline"}.' } as Json;

const TOOLS: Tool[] = [
  {
    name: 'list_tables',
    title: 'List tables',
    description:
      'Lists the tables you may read, with their fields, which fields you may read, filter on and fill in when creating a record, and whether you may create records at all.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (p, s) => {
      const tables = [];
      for (const t of p.schema.all()) {
        const access = await p.access.tableAccess(s, t.name);
        if (!access) continue;
        const readable = new Set(access.readable);
        tables.push({
          name: t.name,
          label: t.label,
          module: t.module,
          display: t.display ?? null,
          fields: t.fields
            .filter((f) => !f.secret && readable.has(f.name))
            .map((f) => ({
              name: f.name,
              type: f.type,
              label: f.label ?? f.name,
              required: !!f.required,
              ref: f.ref ?? null,
              choices: f.choices ? f.choices.map((c) => c.value) : null,
              system: !!f.system,
            })),
          filterable: access.queryable,
          canCreate: access.canCreate,
          createFields: access.createFields,
        });
      }
      return { tables };
    },
  },
  {
    name: 'search_records',
    title: 'Search records',
    description:
      'Searches the records of one table that you may read. Use "q" for free text, or "filter" for exact conditions in the policy syntax, ' +
      'for example {"status": {"$in": ["new", "open"]}} or {"assigned_to": "$user.id"}. Returns at most "limit" records and the total.',
    inputSchema: {
      type: 'object',
      properties: {
        table,
        q: { type: 'string', description: 'Free text to look for in the search fields of the table.', maxLength: 200 },
        filter: { type: 'object', description: 'Conditions in the policy syntax: field equals value, or operators such as $in, $ne, $gt, $lt.' },
        sort: { type: 'string', description: 'Field to sort on.', maxLength: 63 },
        order: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 20.' },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['table'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (p, s, a) =>
      p.records.list(s, String(a.table), {
        q: a.q as string | undefined,
        filter: a.filter,
        sort: a.sort as string | undefined,
        order: a.order as 'asc' | 'desc' | undefined,
        limit: (a.limit as number | undefined) ?? 20,
        offset: a.offset as number | undefined,
      }),
  },
  {
    name: 'get_record',
    title: 'Read a record',
    description: 'Reads one record, with only the fields you may read.',
    inputSchema: { type: 'object', properties: { table, id }, required: ['table', 'id'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (p, s, a) => p.records.get(s, String(a.table), String(a.id)),
  },
  {
    name: 'create_record',
    title: 'Create a record',
    description:
      'Creates a record in a table. Only the fields that list_tables shows under createFields may be filled in; required fields must be. The change is recorded in the timeline as made by you via MCP.',
    inputSchema: { type: 'object', properties: { table, fields }, required: ['table', 'fields'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (p, s, a) => p.records.create(s, String(a.table), a.fields),
  },
  {
    name: 'update_record',
    title: 'Change a record',
    description:
      'Changes fields of an existing record. Give only the fields to change. The policies decide which fields you may change. The change is recorded in the timeline as made by you via MCP.',
    inputSchema: { type: 'object', properties: { table, id, fields }, required: ['table', 'id', 'fields'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (p, s, a) => p.records.update(s, String(a.table), String(a.id), a.fields),
  },
  {
    name: 'get_timeline',
    title: 'Read the timeline',
    description: 'Reads the history of a record: who created and changed it, when and what, limited to the fields you may read.',
    inputSchema: { type: 'object', properties: { table, id }, required: ['table', 'id'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (p, s, a) => ({ entries: await p.records.timeline(s, String(a.table), String(a.id)) }),
  },
  {
    name: 'explain_access',
    title: 'Explain access',
    description:
      'Explains, rule by rule, why you may or may not perform an action (read, create, update or delete) on a record. Administrators may ask about another user.',
    inputSchema: {
      type: 'object',
      properties: {
        table,
        id,
        action: { type: 'string', enum: ['read', 'create', 'update', 'delete'], description: 'Default read.' },
        user: { type: 'string', description: 'Administrators only: the id of the user to explain.', maxLength: 200 },
      },
      required: ['table', 'id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (p, s, a) => explainRecordAccess(p, s, String(a.table), String(a.id), String(a.action ?? 'read'), a.user as string | undefined),
  },
  {
    name: 'list_work',
    title: 'List work',
    description:
      'Lists open work items across tables, sorted by deadline: assigned to you ("mine"), not assigned ("unassigned") or in a group ("group:<group id>").',
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', description: 'mine (default), unassigned or group:<group id>.', maxLength: 210 },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 20.' },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (p, s, a) =>
      listWork(p, s, { view: parseWorkView((a.view as string | undefined) ?? null), limit: (a.limit as number | undefined) ?? 20, offset: a.offset as number | undefined }),
  },
];

const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** Checks tool arguments against the subset of JSON Schema that the tools above use. Returns the first problem. */
export function checkArguments(schema: Schema | Json, value: unknown, path = 'arguments'): string | null {
  const sc = schema as Schema;
  switch (sc.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path} must be an object`;
      const obj = value as Json;
      for (const r of sc.required ?? []) if (obj[r] === undefined) return `${path}.${r} is required`;
      for (const [k, v] of Object.entries(obj)) {
        const prop = sc.properties?.[k];
        if (!prop) {
          if (sc.additionalProperties === false) return `${path}.${k} is not a known argument`;
          continue;
        }
        const err = checkArguments(prop, v, `${path}.${k}`);
        if (err) return err;
      }
      return null;
    }
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      if (sc.minLength !== undefined && value.length < sc.minLength) return `${path} must not be empty`;
      if (sc.maxLength !== undefined && value.length > sc.maxLength) return `${path} is too long`;
      if (sc.enum && !sc.enum.includes(value)) return `${path} must be one of ${sc.enum.join(', ')}`;
      return null;
    case 'integer':
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) return `${path} must be an integer`;
      if (sc.minimum !== undefined && value < sc.minimum) return `${path} must be at least ${sc.minimum}`;
      if (sc.maximum !== undefined && value > sc.maximum) return `${path} must be at most ${sc.maximum}`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} must be true or false`;
    default:
      return null;
  }
}

/** The tool list as clients see it (without the implementation). */
export function mcpTools(): Json[] {
  return TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: { $schema: 'https://json-schema.org/draft/2020-12/schema', ...t.inputSchema },
    annotations: t.annotations,
  }));
}

class RpcError extends Error {
  code: number;
  status: number;
  data?: unknown;
  constructor(code: number, message: string, status = 200, data?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Mcp-Name may be sent as =?base64?...?= for names that are not plain ASCII. */
function decodeHeaderValue(v: string | undefined): string | undefined {
  const m = v === undefined ? null : /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v);
  return m ? Buffer.from(m[1], 'base64').toString('utf8') : v;
}

/** A browser page on another site must not drive the MCP server (DNS rebinding); agents send no Origin. */
function originAllowed(req: IncomingMessage): boolean {
  const origin = header(req, 'origin');
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function reply(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extra,
  });
  res.end(JSON.stringify(body));
}

function errorBody(id: JsonId, code: number, message: string, data?: unknown): Json {
  return { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } };
}

interface Era {
  /** The negotiated protocol version. */
  version: string;
  /** True for 2026-07-28 and later: results carry resultType and serverInfo. */
  stateless: boolean;
}

/** Works out which protocol version a request speaks, and checks the required headers. */
function eraOf(req: IncomingMessage, method: string, params: Json): Era {
  const meta = params._meta && typeof params._meta === 'object' ? (params._meta as Json) : {};
  const headerVersion = header(req, 'mcp-protocol-version');
  const metaVersion = meta[META_VERSION];
  if (method === 'initialize' || metaVersion === undefined) {
    // Clients of 2025-11-25 and earlier: initialize, then the version only in the header (default 2025-03-26).
    if (headerVersion !== undefined && method !== 'initialize' && !MCP_LEGACY_VERSIONS.includes(headerVersion) && headerVersion !== MCP_VERSION) {
      throw new RpcError(UNSUPPORTED_VERSION, 'Unsupported protocol version', 400, { supported: [MCP_VERSION, ...MCP_LEGACY_VERSIONS], requested: headerVersion });
    }
    if (headerVersion === MCP_VERSION && method !== 'initialize') {
      throw new RpcError(INVALID_PARAMS, `Protocol version ${MCP_VERSION} requires _meta["${META_VERSION}"] on every request`, 400);
    }
    return { version: headerVersion && MCP_LEGACY_VERSIONS.includes(headerVersion) ? headerVersion : '2025-03-26', stateless: false };
  }
  if (typeof metaVersion !== 'string' || metaVersion !== MCP_VERSION) {
    throw new RpcError(UNSUPPORTED_VERSION, 'Unsupported protocol version', 400, { supported: [MCP_VERSION], requested: metaVersion });
  }
  if (headerVersion !== metaVersion) throw new RpcError(HEADER_MISMATCH, 'MCP-Protocol-Version header does not match _meta', 400);
  if (header(req, 'mcp-method') !== method) throw new RpcError(HEADER_MISMATCH, 'Mcp-Method header does not match the method', 400);
  if (method === 'tools/call' && decodeHeaderValue(header(req, 'mcp-name')) !== params.name) {
    throw new RpcError(HEADER_MISMATCH, 'Mcp-Name header does not match the tool name', 400);
  }
  return { version: MCP_VERSION, stateless: true };
}

async function callTool(platform: Platform, subject: Subject, params: Json): Promise<Json> {
  const tool = typeof params.name === 'string' ? TOOL_BY_NAME.get(params.name) : undefined;
  if (!tool) throw new RpcError(INVALID_PARAMS, `Unknown tool: ${String(params.name)}`);
  const args = params.arguments === undefined ? {} : params.arguments;
  const problem = checkArguments(tool.inputSchema, args);
  // Invalid input is a tool error the model can read and correct, not a protocol error.
  if (problem) return { content: [{ type: 'text', text: `Invalid input: ${problem}` }], isError: true };
  try {
    const result = (await tool.run(platform, subject, args as Json)) as Json;
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false };
  } catch (err) {
    if (err instanceof ServryError) {
      const details = err.details ? ` ${JSON.stringify(err.details)}` : '';
      return { content: [{ type: 'text', text: `${err.message}${details}` }], isError: true };
    }
    log.error(`Internal error in MCP tool ${tool.name}`, { error: err });
    return { content: [{ type: 'text', text: 'Internal error' }], isError: true };
  }
}

function serverInfo(platform: Platform): Json {
  const core = platform.modules.find((m) => m.name === 'core');
  return { name: 'servry', title: 'Servry', version: core?.version ?? '0.0.0' };
}

async function dispatch(platform: Platform, subject: Subject, era: Era, method: string, params: Json): Promise<Json> {
  switch (method) {
    case 'server/discover':
      if (!era.stateless) break;
      return {
        supportedVersions: [MCP_VERSION],
        capabilities: { tools: { listChanged: false } },
        instructions: INSTRUCTIONS,
        ttlMs: 300_000,
        cacheScope: 'private',
      };
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return {
        protocolVersion: MCP_LEGACY_VERSIONS.includes(requested) ? requested : MCP_LEGACY_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: serverInfo(platform),
        instructions: INSTRUCTIONS,
      };
    }
    case 'ping':
      // Removed in 2026-07-28, still part of the earlier versions.
      if (era.stateless) break;
      return {};
    case 'tools/list':
      return era.stateless ? { tools: mcpTools(), ttlMs: 300_000, cacheScope: 'private' } : { tools: mcpTools() };
    case 'tools/call':
      return callTool(platform, subject, params);
  }
  throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`, era.stateless ? 404 : 200);
}

/** POST /mcp. GET and DELETE get 405 from the router: Servry offers no server-initiated stream and has no sessions. */
export function mcpRoute(): Route {
  return {
    method: 'POST',
    path: '/mcp',
    auth: 'none',
    formatError: (status, message) => errorBody(null, status === 400 ? PARSE_ERROR : INTERNAL_ERROR, status === 400 ? 'Parse error' : message),
    handler: async ({ req, res, body, subject, platform }) => {
      if (!originAllowed(req)) return reply(res, 403, errorBody(null, INVALID_REQUEST, 'Origin not allowed'));
      if (!body || typeof body !== 'object' || Array.isArray(body) || (body as Json).jsonrpc !== '2.0') {
        return reply(res, 400, errorBody(null, INVALID_REQUEST, 'Expected one JSON-RPC 2.0 message'));
      }
      const msg = body as Json;
      const rpcId = msg.id;
      // A notification or a response to the server (which sends no requests): accepted, nothing to answer.
      if (rpcId === undefined) {
        if (typeof msg.method !== 'string' && msg.result === undefined && msg.error === undefined) {
          return reply(res, 400, errorBody(null, INVALID_REQUEST, 'Invalid JSON-RPC message'));
        }
        res.writeHead(202, { 'cache-control': 'no-store' });
        res.end();
        return;
      }
      const idOk = typeof rpcId === 'string' || (typeof rpcId === 'number' && Number.isFinite(rpcId));
      if (!idOk || typeof msg.method !== 'string') {
        return reply(res, 400, errorBody(idOk ? (rpcId as JsonId) : null, INVALID_REQUEST, 'Invalid JSON-RPC request'));
      }
      const method = msg.method;
      const params = msg.params === undefined ? {} : msg.params;
      if (!params || typeof params !== 'object' || Array.isArray(params)) {
        return reply(res, 200, errorBody(rpcId as JsonId, INVALID_PARAMS, 'params must be an object'));
      }
      if (!subject) {
        // Every request signs in on its own: an API token (or an OIDC access token) as a bearer token.
        return reply(res, 401, errorBody(rpcId as JsonId, INVALID_REQUEST, 'Authentication required'), { 'www-authenticate': 'Bearer realm="servry"' });
      }
      try {
        const era = eraOf(req, method, params as Json);
        const result = await dispatch(platform, { ...subject, via: 'mcp' }, era, method, params as Json);
        const out = era.stateless ? { resultType: 'complete', ...result, _meta: { [META_SERVER]: serverInfo(platform) } } : result;
        return reply(res, 200, { jsonrpc: '2.0', id: rpcId, result: out });
      } catch (err) {
        if (err instanceof RpcError) return reply(res, err.status, errorBody(rpcId as JsonId, err.code, err.message, err.data));
        log.error(`Internal error in MCP method ${method}`, { error: err });
        return reply(res, 500, errorBody(rpcId as JsonId, INTERNAL_ERROR, 'Internal error'));
      }
    },
  };
}
