// SPDX-License-Identifier: AGPL-3.0-or-later
// SCIM 2.0 (RFC 7643 and RFC 7644) for users and groups, so an identity provider such as Microsoft Entra ID or
// Keycloak can create, change and deactivate them. The subset those providers use: Users with userName, name,
// emails, active and externalId; Groups with displayName, externalId and members; filters 'eq' on a few attributes;
// paging with startIndex and count; PATCH with add, replace and remove.
//
// The provider signs in with an ordinary Servry API token of the system user 'scim' (create it with
// `cli.ts create-scim-token`). That user has the role 'scim', and every change goes through RecordService with the
// policies below, so it is checked by the access-control model, appears on the timeline with SCIM as the actor and
// is sent as CloudEvents like every other change.

import type { ServerResponse } from 'node:http';
import type { Platform, Route, RouteContext } from './platform.ts';
import type { PolicyInput } from './access/policy.ts';
import type { Subject } from './access/compile.ts';
import type { Row } from './schema.ts';
import { SYSTEM_SUBJECT } from './access/engine.ts';
import { ServryError, ValidationError } from './errors.ts';

export const SCIM_USER_ID = 'scim';
const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
const GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error';
const MAX_COUNT = 200;

/** What the role 'scim' may do: manage people (not system users) and groups, but never roles or tokens. */
export const scimPolicies: PolicyInput[] = [
  {
    // Reading has no condition, so SCIM can filter on userName and externalId; the SCIM routes still show only
    // staff and customer users.
    id: 'core.user.scim-read',
    description: 'SCIM provisioning reads the identity fields of users.',
    table: 'user',
    actions: ['read'],
    roles: ['scim'],
    fields: { read: ['id', 'name', 'email', 'kind', 'active', 'user_name', 'external_id', 'created_at', 'updated_at'] },
  },
  {
    id: 'core.user.scim',
    description: 'SCIM provisioning creates and changes staff and customer users: name, email, user name, external id and active.',
    table: 'user',
    actions: ['create', 'update'],
    roles: ['scim'],
    when: { kind: { $in: ['staff', 'customer'] } },
    fields: { write: ['name', 'email', 'active', 'user_name', 'external_id'] },
  },
  {
    id: 'core.group.scim',
    description: 'SCIM provisioning manages groups: name and external id.',
    table: 'group',
    actions: ['read', 'create', 'update', 'delete'],
    roles: ['scim'],
    fields: { write: ['name', 'external_id'] },
  },
  {
    id: 'core.group_member.scim',
    description: 'SCIM provisioning manages group memberships.',
    table: 'group_member',
    actions: ['read', 'create', 'delete'],
    roles: ['scim'],
  },
];

/** A SCIM error (RFC 7644 3.12). */
class ScimError extends ServryError {
  constructor(status: number, detail: string, scimType?: string) {
    super(status, detail, scimType ? { scimType } : undefined);
  }
}

function sendScim(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const headers: Record<string, string> = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extra,
  };
  if (body === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  headers['content-type'] = 'application/scim+json; charset=utf-8';
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function formatError(status: number, message: string, details?: unknown): unknown {
  const scimType = (details as { scimType?: string } | undefined)?.scimType;
  return { schemas: [ERROR_SCHEMA], status: String(status), ...(scimType ? { scimType } : {}), detail: message };
}

function base(ctx: RouteContext): string {
  const proto = String(ctx.req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() || 'http';
  return `${proto === 'https' ? 'https' : 'http'}://${ctx.req.headers.host ?? 'localhost'}/scim/v2`;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const bool = (v: unknown): boolean => (typeof v === 'string' ? v.toLowerCase() === 'true' : !!v);

function meta(ctx: RouteContext, type: 'User' | 'Group', row: Row) {
  return {
    resourceType: type,
    created: row.created_at,
    lastModified: row.updated_at,
    location: `${base(ctx)}/${type}s/${encodeURIComponent(String(row.id))}`,
  };
}

function userResource(ctx: RouteContext, row: Row, groups: Row[]) {
  const name = String(row.name ?? '');
  return {
    schemas: [USER_SCHEMA],
    id: String(row.id),
    ...(row.external_id ? { externalId: row.external_id } : {}),
    userName: row.user_name ?? row.email ?? String(row.id),
    name: { formatted: name },
    displayName: name,
    active: !!row.active,
    emails: row.email ? [{ value: row.email, type: 'work', primary: true }] : [],
    groups: groups.map((g) => ({ value: String(g.id), display: g.name, $ref: `${base(ctx)}/Groups/${encodeURIComponent(String(g.id))}` })),
    meta: meta(ctx, 'User', row),
  };
}

async function groupResource(ctx: RouteContext, s: Subject, row: Row, withMembers = true) {
  const out: Record<string, unknown> = {
    schemas: [GROUP_SCHEMA],
    id: String(row.id),
    ...(row.external_id ? { externalId: row.external_id } : {}),
    displayName: row.name,
    meta: meta(ctx, 'Group', row),
  };
  if (withMembers) {
    const all = await allRows(ctx.platform, s, 'group_member', { group: String(row.id) });
    out.members = all.map((m) => ({ value: String(m.user), type: 'User', $ref: `${base(ctx)}/Users/${encodeURIComponent(String(m.user))}` }));
  }
  return out;
}

async function allRows(p: Platform, s: Subject, table: string, filter: Record<string, unknown>): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await p.records.list(s, table, { filter, limit: 200, offset, sort: 'created_at', order: 'asc' });
    rows.push(...page.rows);
    if (page.rows.length < 200) return rows;
  }
}

/** Only `<attribute> eq "<value>"` (RFC 7644 3.4.2.2), on the attributes identity providers search on. */
function parseFilter(filter: string | null, attrs: Record<string, string>): Record<string, unknown> | null {
  if (!filter) return null;
  const m = /^\s*([A-Za-z.]+)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter);
  const field = m ? attrs[m[1]!.toLowerCase()] : undefined;
  if (!m || !field) throw new ScimError(400, 'Only filters of the form <attribute> eq "<value>" are supported', 'invalidFilter');
  return { [field]: m[2]!.replace(/\\(.)/g, '$1') };
}

function paging(query: URLSearchParams): { startIndex: number; count: number } {
  const startIndex = Math.max(1, Math.trunc(Number(query.get('startIndex') ?? 1)) || 1);
  const raw = query.get('count');
  const count = raw === null ? 100 : Math.min(MAX_COUNT, Math.max(0, Math.trunc(Number(raw)) || 0));
  return { startIndex, count };
}

/** The Servry fields from a SCIM User (full resource, for POST and PUT). */
function userFields(body: unknown): Row {
  if (!body || typeof body !== 'object') throw new ScimError(400, 'The request body must be a SCIM User', 'invalidSyntax');
  const b = body as Record<string, unknown>;
  const userName = str(b.userName);
  if (!userName) throw new ScimError(400, "'userName' is required", 'invalidValue');
  return { user_name: userName, ...nameAndEmail(b), external_id: str(b.externalId), active: b.active === undefined ? true : bool(b.active) };
}

function nameAndEmail(b: Record<string, unknown>): Row {
  const out: Row = {};
  const n = (b.name ?? {}) as Record<string, unknown>;
  const name = str(b.displayName) ?? str(n.formatted) ?? ([str(n.givenName), str(n.familyName)].filter(Boolean).join(' ') || null) ?? str(b.userName);
  if (name) out.name = name.slice(0, 200);
  if (Array.isArray(b.emails)) {
    const emails = b.emails as Record<string, unknown>[];
    const email = emails.find((e) => e && e.primary === true) ?? emails.find((e) => e && e.type === 'work') ?? emails[0];
    out.email = str(email?.value);
  }
  return out;
}

async function userByName(p: Platform, userName: string, exceptId?: string): Promise<boolean> {
  const rows = await p.records.find('user', { user_name: userName });
  return rows.some((r) => String(r.id) !== exceptId);
}

async function groupsOf(p: Platform, s: Subject, userId: string): Promise<Row[]> {
  const links = await allRows(p, s, 'group_member', { user: userId });
  const out: Row[] = [];
  for (const l of links) {
    const g = await p.records.load('group', String(l.group));
    if (g) out.push(g);
  }
  return out;
}

async function getUser(ctx: RouteContext, id: string): Promise<Row> {
  let row: Row | null = null;
  try {
    row = await ctx.platform.records.get(ctx.subject!, 'user', id);
  } catch {
    row = null;
  }
  // SCIM shows only people, never system users (including the SCIM user itself).
  if (!row || !['staff', 'customer'].includes(String(row.kind))) throw new ScimError(404, `User ${id} not found`);
  return row;
}

async function getGroup(ctx: RouteContext, id: string): Promise<Row> {
  try {
    return await ctx.platform.records.get(ctx.subject!, 'group', id);
  } catch {
    throw new ScimError(404, `Group ${id} not found`);
  }
}

interface PatchOp {
  op: 'add' | 'replace' | 'remove';
  path: string | null;
  value: unknown;
}

function patchOps(body: unknown): PatchOp[] {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!Array.isArray(b.schemas) || !b.schemas.includes(PATCH_SCHEMA) || !Array.isArray(b.Operations)) {
    throw new ScimError(400, 'The request body must be a SCIM PatchOp', 'invalidSyntax');
  }
  return (b.Operations as Record<string, unknown>[]).map((o) => {
    const op = String(o?.op ?? '').toLowerCase();
    if (op !== 'add' && op !== 'replace' && op !== 'remove') throw new ScimError(400, `Unknown PATCH operation '${String(o?.op)}'`, 'invalidSyntax');
    return { op, path: str(o.path), value: o.value };
  });
}

/** Applies PATCH operations to a user; returns the changed Servry fields. */
function patchUser(ops: PatchOp[]): Row {
  const out: Row = {};
  const set = (path: string, value: unknown, remove: boolean) => {
    const p = path.toLowerCase();
    if (p === 'active') out.active = remove ? false : bool(value);
    else if (p === 'username') out.user_name = remove ? null : str(value);
    else if (p === 'externalid') out.external_id = remove ? null : str(value);
    else if (p === 'displayname' || p === 'name.formatted') out.name = remove ? undefined : str(value);
    else if (p === 'name.givenname' || p === 'name.familyname') {
      // Entra sends given and family name as two operations; keep the parts and join them below.
      (out as Record<string, unknown>)[`_${p}`] = remove ? null : str(value);
    } else if (p === 'emails' || /^emails(\[.*\])?(\.value)?$/.test(p)) {
      out.email = remove ? null : Array.isArray(value) ? nameAndEmail({ emails: value }).email : str(value);
    } else if (p === 'name' && value && typeof value === 'object') Object.assign(out, nameAndEmail({ name: value }));
    // Other attributes (title, addresses, enterprise extension, ...) are not stored in Servry and are ignored.
  };
  for (const o of ops) {
    if (!o.path) {
      if (o.op === 'remove') throw new ScimError(400, "'remove' needs a path", 'noTarget');
      if (!o.value || typeof o.value !== 'object') throw new ScimError(400, 'A PATCH without path needs an object value', 'invalidValue');
      for (const [k, v] of Object.entries(o.value as Record<string, unknown>)) {
        if (k === 'name' || k === 'emails') Object.assign(out, nameAndEmail({ [k]: v }));
        else set(k, v, false);
      }
    } else set(o.path, o.value, o.op === 'remove');
  }
  const given = (out as Record<string, unknown>)['_name.givenname'];
  const family = (out as Record<string, unknown>)['_name.familyname'];
  delete (out as Record<string, unknown>)['_name.givenname'];
  delete (out as Record<string, unknown>)['_name.familyname'];
  if ((given || family) && out.name === undefined) out.name = [given, family].filter(Boolean).join(' ');
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  if ('user_name' in out && !out.user_name) throw new ScimError(400, "'userName' cannot be removed", 'mutability');
  if ('name' in out && !out.name) delete out.name;
  return out;
}

function memberIds(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.map((m) => str((m as Record<string, unknown>)?.value)).filter((v): v is string => !!v);
}

async function setMembers(p: Platform, s: Subject, groupId: string, add: string[], remove: string[] | 'all'): Promise<void> {
  const current = await allRows(p, s, 'group_member', { group: groupId });
  for (const m of current) {
    if (remove === 'all' ? !add.includes(String(m.user)) : remove.includes(String(m.user))) {
      await p.records.delete(s, 'group_member', String(m.id));
    }
  }
  const have = new Set(current.map((m) => String(m.user)));
  if (remove !== 'all') for (const r of remove) have.delete(r);
  for (const u of add) {
    if (have.has(u)) continue;
    const user = await p.records.load('user', u);
    if (!user || !['staff', 'customer'].includes(String(user.kind))) throw new ScimError(400, `Member ${u} is not a user`, 'invalidValue');
    await p.records.create(s, 'group_member', { group: groupId, user: u });
    have.add(u);
  }
}

const guard = (s: Subject | null): Subject => {
  if (!s || !(s.roles.includes('scim') || s.roles.includes('admin'))) throw new ScimError(403, 'This token may not use SCIM');
  return s;
};

/** Validation errors from RecordService become SCIM invalidValue errors. */
async function scimWrite<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ScimError) throw err;
    if (err instanceof ValidationError) throw new ScimError(400, err.message, 'invalidValue');
    throw err;
  }
}

export function scimRoutes(): Route[] {
  const r = (method: Route['method'], path: string, handler: (ctx: RouteContext, s: Subject) => Promise<void>): Route => ({
    method,
    path: `/scim/v2${path}`,
    formatError,
    handler: async (ctx) => {
      const s = guard(ctx.subject);
      await handler(ctx, s);
    },
  });
  const wrap = (fn: (ctx: RouteContext, s: Subject) => Promise<void>) => fn;

  const listUsers = wrap(async (ctx, s) => {
    const p = ctx.platform;
    const filter = parseFilter(ctx.query.get('filter'), { username: 'user_name', externalid: 'external_id', id: 'id', 'emails.value': 'email' });
    const { startIndex, count } = paging(ctx.query);
    const page = await p.records.list(s, 'user', {
      filter: { ...(filter ?? {}), kind: { $in: ['staff', 'customer'] } },
      sort: 'created_at',
      order: 'asc',
      limit: Math.max(1, count),
      offset: startIndex - 1,
    });
    const rows = count === 0 ? [] : page.rows;
    const resources = [];
    for (const row of rows) resources.push(userResource(ctx, row, await groupsOf(p, s, String(row.id))));
    sendScim(ctx.res, 200, { schemas: [LIST_SCHEMA], totalResults: page.total, startIndex, itemsPerPage: resources.length, Resources: resources });
  });

  const listGroups = wrap(async (ctx, s) => {
    const filter = parseFilter(ctx.query.get('filter'), { displayname: 'name', externalid: 'external_id', id: 'id' });
    const { startIndex, count } = paging(ctx.query);
    const page = await ctx.platform.records.list(s, 'group', { filter: filter ?? undefined, sort: 'created_at', order: 'asc', limit: Math.max(1, count), offset: startIndex - 1 });
    const withMembers = !/\bmembers\b/i.test(ctx.query.get('excludedAttributes') ?? '');
    const resources = [];
    for (const row of count === 0 ? [] : page.rows) resources.push(await groupResource(ctx, s, row, withMembers));
    sendScim(ctx.res, 200, { schemas: [LIST_SCHEMA], totalResults: page.total, startIndex, itemsPerPage: resources.length, Resources: resources });
  });

  const sendUser = async (ctx: RouteContext, s: Subject, id: string, status = 200) => {
    const row = await getUser(ctx, id);
    const body = userResource(ctx, row, await groupsOf(ctx.platform, s, id));
    sendScim(ctx.res, status, body, status === 201 ? { location: body.meta.location } : {});
  };
  const sendGroup = async (ctx: RouteContext, s: Subject, id: string, status = 200) => {
    const body = await groupResource(ctx, s, await getGroup(ctx, id));
    sendScim(ctx.res, status, body, status === 201 ? { location: (body.meta as { location: string }).location } : {});
  };

  return [
    {
      method: 'GET',
      path: '/scim/v2/ServiceProviderConfig',
      formatError,
      handler: async (ctx) => {
        guard(ctx.subject);
        sendScim(ctx.res, 200, {
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
          documentationUri: 'https://github.com/Servry/servry/blob/main/docs/scim.md',
          patch: { supported: true },
          bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
          filter: { supported: true, maxResults: MAX_COUNT },
          changePassword: { supported: false },
          sort: { supported: false },
          etag: { supported: false },
          authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'A Servry API token of the SCIM user', primary: true }],
        });
      },
    },
    r('GET', '/Users', listUsers),
    r('GET', '/Users/:id', wrap(async (ctx, s) => sendUser(ctx, s, ctx.params.id!))),
    r(
      'POST',
      '/Users',
      wrap(async (ctx, s) => {
        const fields = userFields(ctx.body);
        if (await userByName(ctx.platform, String(fields.user_name))) throw new ScimError(409, 'A user with this userName already exists', 'uniqueness');
        if (!fields.name) fields.name = fields.user_name;
        const row = await scimWrite(() => ctx.platform.records.create(s, 'user', fields));
        await sendUser(ctx, s, String(row.id), 201);
      }),
    ),
    r(
      'PUT',
      '/Users/:id',
      wrap(async (ctx, s) => {
        const id = ctx.params.id!;
        await getUser(ctx, id);
        const fields = userFields(ctx.body);
        if (await userByName(ctx.platform, String(fields.user_name), id)) throw new ScimError(409, 'A user with this userName already exists', 'uniqueness');
        if (!fields.name) delete fields.name;
        if (!('email' in fields)) fields.email = null;
        await scimWrite(() => ctx.platform.records.update(s, 'user', id, fields));
        await sendUser(ctx, s, id);
      }),
    ),
    r(
      'PATCH',
      '/Users/:id',
      wrap(async (ctx, s) => {
        const id = ctx.params.id!;
        await getUser(ctx, id);
        const fields = patchUser(patchOps(ctx.body));
        if (typeof fields.user_name === 'string' && (await userByName(ctx.platform, fields.user_name, id))) {
          throw new ScimError(409, 'A user with this userName already exists', 'uniqueness');
        }
        if (Object.keys(fields).length) await scimWrite(() => ctx.platform.records.update(s, 'user', id, fields));
        await sendUser(ctx, s, id);
      }),
    ),
    r(
      'DELETE',
      '/Users/:id',
      wrap(async (ctx, s) => {
        // A user who handled cases stays in their history: DELETE deactivates the user, ends their group
        // memberships and frees userName and externalId for a new account. See docs/scim.md.
        const id = ctx.params.id!;
        await getUser(ctx, id);
        for (const m of await allRows(ctx.platform, s, 'group_member', { user: id })) await ctx.platform.records.delete(s, 'group_member', String(m.id));
        await ctx.platform.records.update(s, 'user', id, { active: false, user_name: null, external_id: null });
        sendScim(ctx.res, 204, undefined);
      }),
    ),
    r('GET', '/Groups', listGroups),
    r('GET', '/Groups/:id', wrap(async (ctx, s) => sendGroup(ctx, s, ctx.params.id!))),
    r(
      'POST',
      '/Groups',
      wrap(async (ctx, s) => {
        const b = (ctx.body ?? {}) as Record<string, unknown>;
        const name = str(b.displayName);
        if (!name) throw new ScimError(400, "'displayName' is required", 'invalidValue');
        const row = await scimWrite(() => ctx.platform.records.create(s, 'group', { name, external_id: str(b.externalId) }));
        await scimWrite(() => setMembers(ctx.platform, s, String(row.id), memberIds(b.members), []));
        await sendGroup(ctx, s, String(row.id), 201);
      }),
    ),
    r(
      'PUT',
      '/Groups/:id',
      wrap(async (ctx, s) => {
        const id = ctx.params.id!;
        await getGroup(ctx, id);
        const b = (ctx.body ?? {}) as Record<string, unknown>;
        const name = str(b.displayName);
        if (!name) throw new ScimError(400, "'displayName' is required", 'invalidValue');
        await scimWrite(() => ctx.platform.records.update(s, 'group', id, { name, external_id: str(b.externalId) }));
        await scimWrite(() => setMembers(ctx.platform, s, id, memberIds(b.members), 'all'));
        await sendGroup(ctx, s, id);
      }),
    ),
    r(
      'PATCH',
      '/Groups/:id',
      wrap(async (ctx, s) => {
        const id = ctx.params.id!;
        await getGroup(ctx, id);
        for (const o of patchOps(ctx.body)) {
          const path = o.path?.toLowerCase() ?? null;
          const filtered = o.path ? /^members\[\s*value\s+eq\s+"([^"]+)"\s*\]$/i.exec(o.path) : null;
          if (filtered) {
            if (o.op !== 'remove') throw new ScimError(400, 'Only remove is supported on a filtered members path', 'invalidPath');
            await scimWrite(() => setMembers(ctx.platform, s, id, [], [filtered[1]!]));
          } else if (path === 'members') {
            if (o.op === 'add') await scimWrite(() => setMembers(ctx.platform, s, id, memberIds(o.value), []));
            else if (o.op === 'replace') await scimWrite(() => setMembers(ctx.platform, s, id, memberIds(o.value), 'all'));
            else await scimWrite(() => setMembers(ctx.platform, s, id, [], o.value === undefined ? 'all' : memberIds(o.value)));
            // remove without a value removes every member (RFC 7644 3.5.2.2).
          } else if (path === 'displayname' || path === 'externalid' || path === null) {
            const v = (path === null ? o.value : { [o.path!]: o.value }) as Record<string, unknown>;
            if (o.op === 'remove' && path === 'displayname') throw new ScimError(400, "'displayName' cannot be removed", 'mutability');
            const patch: Row = {};
            for (const [k, val] of Object.entries(v ?? {})) {
              if (k.toLowerCase() === 'displayname') patch.name = str(val);
              else if (k.toLowerCase() === 'externalid') patch.external_id = o.op === 'remove' ? null : str(val);
              else if (k.toLowerCase() === 'members' && path === null) {
                await scimWrite(() => setMembers(ctx.platform, s, id, memberIds(val), o.op === 'replace' ? 'all' : []));
              }
            }
            if (o.op === 'remove' && path === 'externalid') patch.external_id = null;
            if ('name' in patch && !patch.name) throw new ScimError(400, "'displayName' cannot be empty", 'invalidValue');
            if (Object.keys(patch).length) await scimWrite(() => ctx.platform.records.update(s, 'group', id, patch));
          } else {
            throw new ScimError(400, `Unsupported path '${o.path}'`, 'invalidPath');
          }
        }
        if (ctx.query.get('excludedAttributes') || ctx.req.headers['prefer'] === 'return=minimal') return sendScim(ctx.res, 204, undefined);
        await sendGroup(ctx, s, id);
      }),
    ),
    r(
      'DELETE',
      '/Groups/:id',
      wrap(async (ctx, s) => {
        const id = ctx.params.id!;
        await getGroup(ctx, id);
        await setMembers(ctx.platform, s, id, [], 'all');
        try {
          await ctx.platform.records.delete(s, 'group', id);
        } catch (err) {
          if (err instanceof ValidationError) throw new ScimError(409, 'The group is still used, for example by cases; its members were removed', 'mutability');
          throw err;
        }
        sendScim(ctx.res, 204, undefined);
      }),
    ),
  ];
}

/** Creates the SCIM system user if needed and gives it a new API token (shown once). */
export async function issueScimToken(p: Platform): Promise<string> {
  if (!(await p.records.load('user', SCIM_USER_ID))) {
    await p.records.create(SYSTEM_SUBJECT, 'user', { id: SCIM_USER_ID, name: 'SCIM', kind: 'system', roles: ['scim'], active: true });
  }
  return p.issueToken(SCIM_USER_ID);
}
