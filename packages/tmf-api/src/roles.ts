// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF669 Party Role v5 and TMF672 User Roles and Permissions v5, read only.
// Both are views of Servry's access-control model: the roles users have, and the permissions the policies give those
// roles. Administrators see every user; anyone else sees only their own roles and the permissions that apply to them.
// Users are listed through RecordService; their effective roles come from Platform.subjectFor, the same function that
// builds the subject at sign-in, so these APIs show exactly what the access engine uses.

import type { Action, Platform, Policy, Route, Subject } from '@servry/core';
import { ForbiddenError, NotFoundError, ValidationError } from '@servry/core';
import { listAll, parseFields, parsePaging, selectFields, sendList, tmfRoute, type TmfContext } from './base.ts';
import {
  PARTY_ROLE_PATH,
  PARTY_ROLE_SPECIFICATION_PATH,
  PERMISSION_SET_PATH,
  PERMISSION_SPECIFICATION_PATH,
  PERMISSION_SPECIFICATION_SET_PATH,
  hrefOf,
} from './paths.ts';

/** The role that may read every user's roles and permissions (the same role the REST API treats as administrator). */
const ADMIN_ROLE = 'admin';

/**
 * Id of the permission specification set with the policies that apply to every signed-in user (policies without
 * roles). These APIs reserve '*' for it; do not use '*' as a role name.
 */
export const EVERYONE_SET = '*';

type Resource = Record<string, unknown>;

const isAdmin = (s: Subject): boolean => s.roles.includes(ADMIN_ROLE);

/** Where a role of a user comes from: assigned in `user.roles`, the user's `kind`, or added by a module. */
type RoleSource = 'assigned' | 'kind' | 'module';

interface UserRoles {
  id: string;
  name: string | null;
  subject: Subject;
  sources: Map<string, RoleSource>;
}

async function rolesOf(p: Platform, user: Record<string, unknown>): Promise<UserRoles | null> {
  const subject = await p.subjectFor(String(user.id));
  if (!subject) return null;
  return describe(subject, user);
}

function describe(subject: Subject, user: { name?: unknown; kind?: unknown; roles?: unknown }): UserRoles {
  const assigned = new Set(Array.isArray(user.roles) ? user.roles.map(String) : []);
  const sources = new Map<string, RoleSource>();
  for (const role of [...subject.roles].sort()) {
    sources.set(role, assigned.has(role) ? 'assigned' : role === String(user.kind ?? subject.attrs.kind ?? '') ? 'kind' : 'module');
  }
  return { id: subject.id, name: (user.name as string | undefined) ?? subject.name ?? null, subject, sources };
}

/**
 * The users whose roles the signed-in user may see. Administrators see every active user they can read through
 * RecordService; anyone else sees only themselves. `only` limits the result to one user id.
 */
async function visibleUsers(ctx: TmfContext, only?: string): Promise<UserRoles[]> {
  const { platform: p, subject: s } = ctx;
  if (!isAdmin(s)) {
    if (only !== undefined && only !== s.id) return [];
    // The own user record (core.user.self) tells which roles are assigned; a token subject without one still has its roles.
    const own = await p.records.get(s, 'user', s.id).catch((err: unknown) => {
      if (err instanceof NotFoundError || err instanceof ForbiddenError) return {} as Record<string, unknown>;
      throw err;
    });
    return [describe(s, { name: own.name ?? s.name, kind: own.kind ?? s.attrs.kind, roles: own.roles })];
  }
  const rows = await listAll(p, s, 'user', only !== undefined ? { id: only } : {});
  const out: UserRoles[] = [];
  for (const row of rows) {
    const roles = await rolesOf(p, row);
    if (roles) out.push(roles);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// Filters and paging over computed resources

type Getter = (r: Resource) => unknown;

/** Reads a dotted attribute path, such as 'engagedParty.id'. */
const path =
  (dotted: string): Getter =>
  (r) =>
    dotted.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Resource)[k] : undefined), r);

const RESERVED = new Set(['fields', 'offset', 'limit', 'sort']);

/** `attr=value` and `attr=a,b` on the listed attributes; anything else is a 400, as in the other TMF APIs here. */
function filterResources(query: URLSearchParams, items: Resource[], allowed: string[]): Resource[] {
  let out = items;
  for (const [key, raw] of query) {
    if (RESERVED.has(key)) continue;
    if (!allowed.includes(key)) throw new ValidationError(`Filtering on '${key.slice(0, 64)}' is not supported`);
    const values = new Set(raw.split(',').map((v) => v.trim()));
    const get = path(key);
    out = out.filter((r) => values.has(String(get(r) ?? '')));
  }
  return out;
}

function sendPage(ctx: TmfContext, items: Resource[], allowed: string[]): void {
  if (ctx.query.has('sort')) throw new ValidationError('Sorting is not supported on this resource');
  const fields = parseFields(ctx.query);
  const { offset, limit } = parsePaging(ctx.query);
  const matched = filterResources(ctx.query, items, allowed);
  sendList(
    ctx,
    matched.slice(offset, offset + limit).map((r) => selectFields(r, fields)),
    matched.length,
  );
}

/** A collection and its items, computed per request from the access-control model. */
function readOnlyRoutes(
  collection: string,
  filters: string[],
  all: (ctx: TmfContext) => Promise<Resource[]>,
  one: (ctx: TmfContext, id: string) => Promise<Resource | undefined>,
): Route[] {
  return [
    tmfRoute('GET', collection, async (ctx) => sendPage(ctx, await all(ctx), filters)),
    tmfRoute('GET', `${collection}/:id`, async (ctx) => {
      const found = await one(ctx, ctx.params.id);
      if (!found) throw new NotFoundError();
      return selectFields(found, parseFields(ctx.query));
    }),
  ];
}

// References

const userRef = (u: UserRoles): Resource => {
  const ref: Resource = { id: u.id };
  if (u.name) ref.name = u.name;
  ref['@type'] = 'PartyRef';
  // A Servry user is a person; Servry has no TMF632 individual for staff users, so there is no href.
  ref['@referredType'] = 'Individual';
  return ref;
};

const specRef = (role: string): Resource => ({
  id: role,
  href: hrefOf(PARTY_ROLE_SPECIFICATION_PATH, role),
  name: role,
  '@type': 'PartyRoleSpecificationRef',
});

const setRef = (set: string): Resource => ({
  id: set,
  href: hrefOf(PERMISSION_SPECIFICATION_SET_PATH, set),
  name: set === EVERYONE_SET ? 'Every signed-in user' : set,
  '@type': 'PermissionSpecificationSetRef',
});

/** The id of one permission: a policy and one of its actions. */
const permissionId = (p: Policy, action: Action): string => `${p.id}:${action}`;

const permissionRef = (p: Policy, action: Action): Resource => ({
  id: permissionId(p, action),
  href: hrefOf(PERMISSION_SPECIFICATION_PATH, permissionId(p, action)),
  name: `${p.id} (${action})`,
  '@type': 'PermissionSpecificationRef',
});

// TMF669 PartyRole: one per user and role

/** Id of a party role: the user id and the role, each URI-encoded, joined by ':'. */
export const partyRoleId = (userId: string, role: string): string => `${encodeURIComponent(userId)}:${encodeURIComponent(role)}`;

function toPartyRole(u: UserRoles, role: string, source: RoleSource): Resource {
  const id = partyRoleId(u.id, role);
  return {
    id,
    href: hrefOf(PARTY_ROLE_PATH, id),
    name: role,
    role,
    engagedParty: userRef(u),
    partyRoleSpecification: specRef(role),
    status: 'active',
    characteristic: [{ name: 'source', value: source, valueType: 'string', '@type': 'StringCharacteristic' }],
    '@type': 'PartyRole',
  };
}

function partyRolesOf(users: UserRoles[]): Resource[] {
  return users.flatMap((u) => [...u.sources].map(([role, source]) => toPartyRole(u, role, source)));
}

function parsePartyRoleId(id: string): { userId: string; role: string } | null {
  const parts = id.split(':');
  if (parts.length !== 2) return null;
  try {
    return { userId: decodeURIComponent(parts[0]), role: decodeURIComponent(parts[1]) };
  } catch {
    return null;
  }
}

// TMF669 PartyRoleSpecification: one per Servry role

/** Every role the access model knows: in policies, as a user kind, or held by a visible user. */
function knownRoles(p: Platform, users: UserRoles[]): string[] {
  const roles = new Set<string>();
  for (const pol of p.access.policies) for (const r of [...pol.roles, ...pol.exceptRoles]) roles.add(r);
  const kind = p.schema.get('user').fields.find((f) => f.name === 'kind');
  for (const c of kind?.choices ?? []) roles.add(String(c.value));
  for (const u of users) for (const r of u.sources.keys()) roles.add(r);
  return [...roles].sort();
}

function hasPolicies(p: Platform, role: string): boolean {
  return p.access.policies.some((pol) => pol.roles.includes(role));
}

function toPartyRoleSpecification(p: Platform, role: string): Resource {
  const spec: Resource = {
    id: role,
    href: hrefOf(PARTY_ROLE_SPECIFICATION_PATH, role),
    name: role,
    description: `Servry role '${role}'`,
    status: 'active',
  };
  if (hasPolicies(p, role)) spec.permissionSpecificationSet = [setRef(role)];
  spec['@type'] = 'PartyRoleSpecification';
  return spec;
}

/** The roles the signed-in user may see: all of them for an administrator, otherwise their own. */
async function visibleRoles(ctx: TmfContext): Promise<string[]> {
  if (!isAdmin(ctx.subject)) return [...new Set(ctx.subject.roles)].sort();
  return knownRoles(ctx.platform, await visibleUsers(ctx));
}

// TMF672 PermissionSpecification: one per policy and action

const stringSpec = (name: string, description: string, value: string): Resource => ({
  name,
  description,
  valueType: 'string',
  characteristicValueSpecification: [{ valueType: 'string', value, '@type': 'StringCharacteristicValueSpecification' }],
  '@type': 'CharacteristicSpecification',
});

const arraySpec = (name: string, description: string, value: string[]): Resource => ({
  name,
  description,
  valueType: 'array',
  characteristicValueSpecification: [{ valueType: 'array', value, '@type': 'StringArrayCharacteristicValueSpecification' }],
  '@type': 'CharacteristicSpecification',
});

const objectSpec = (name: string, description: string, value: unknown): Resource => ({
  name,
  description,
  valueType: 'object',
  characteristicValueSpecification: [{ valueType: 'object', value, '@type': 'ObjectCharacteristicValueSpecification' }],
  '@type': 'CharacteristicSpecification',
});

function toPermissionSpecification(p: Policy, action: Action): Resource {
  const id = permissionId(p, action);
  const chars: Resource[] = [
    stringSpec('effect', 'allow, or deny (a deny always wins over an allow)', p.effect),
    stringSpec('module', 'The Servry module that declares the policy', p.module),
    arraySpec('roles', 'Roles the policy applies to; empty means every signed-in user', p.roles),
  ];
  if (p.exceptRoles.length) chars.push(arraySpec('exceptRoles', 'Roles exempt from this deny', p.exceptRoles));
  if (p.whenInput && Object.keys(p.whenInput).length) {
    chars.push(objectSpec('condition', 'Row condition in the Servry policy syntax (docs/07-access-control-model.md)', p.whenInput));
  }
  if ((action === 'create' || action === 'update') && p.checkInput) {
    chars.push(objectSpec('check', 'Condition a new or changed record must meet', p.checkInput));
  }
  const f = p.fields;
  if (action === 'read' && f.read && f.read !== '*') chars.push(arraySpec('readFields', 'Fields this permission makes readable', f.read));
  if ((action === 'create' || action === 'update') && f.write && f.write !== '*') {
    chars.push(arraySpec('writeFields', 'Fields this permission makes writable', f.write));
  }
  if (f.exclude?.length) chars.push(arraySpec('excludedFields', 'Fields this permission never covers', f.exclude));
  return {
    id,
    href: hrefOf(PERMISSION_SPECIFICATION_PATH, id),
    name: `${p.id} (${action})`,
    description: p.description,
    function: p.table,
    action,
    specificationCharacteristic: chars,
    '@type': 'PermissionSpecification',
  };
}

/** Every (policy, action) pair the signed-in user may see: all for an administrator, otherwise the ones that apply to them. */
function visiblePermissions(ctx: TmfContext): { policy: Policy; action: Action }[] {
  const { platform: p, subject: s } = ctx;
  const admin = isAdmin(s);
  return p.access.policies
    .filter((pol) => admin || p.access.roleMatch(pol, s))
    .flatMap((policy) => policy.actions.map((action) => ({ policy, action })));
}

// TMF672 PermissionSpecificationSet: the permissions of one role, plus one set for every signed-in user

function setMembers(p: Platform, set: string): { policy: Policy; action: Action }[] {
  return p.access.policies
    .filter((pol) => (set === EVERYONE_SET ? pol.roles.length === 0 : pol.roles.includes(set)))
    .flatMap((policy) => policy.actions.map((action) => ({ policy, action })));
}

function toPermissionSpecificationSet(p: Platform, set: string): Resource {
  return {
    id: set,
    href: hrefOf(PERMISSION_SPECIFICATION_SET_PATH, set),
    name: set === EVERYONE_SET ? 'Every signed-in user' : set,
    description: set === EVERYONE_SET ? 'Policies without roles: they apply to every signed-in user' : `Policies for the Servry role '${set}'`,
    involvementRole: set,
    permissionSpecification: setMembers(p, set).map(({ policy, action }) => permissionRef(policy, action)),
    '@type': 'PermissionSpecificationSet',
  };
}

/** The sets the signed-in user may see: those with at least one policy, and for others only their own roles. */
function visibleSets(ctx: TmfContext): string[] {
  const { platform: p, subject: s } = ctx;
  const sets = new Set<string>();
  for (const pol of p.access.policies) {
    if (!pol.roles.length) sets.add(EVERYONE_SET);
    for (const r of pol.roles) sets.add(r);
  }
  return [...sets].filter((set) => isAdmin(s) || set === EVERYONE_SET || s.roles.includes(set)).sort();
}

// TMF672 PermissionSet: one per user, with the permissions that apply to them

function toPermissionSet(p: Platform, u: UserRoles): Resource {
  const permission: Resource[] = [];
  for (const policy of p.access.policies) {
    if (!p.access.roleMatch(policy, u.subject)) continue;
    // A deny the user is exempt from does not apply to them.
    if (policy.effect === 'deny' && p.access.exempt(policy, u.subject)) continue;
    const via = policy.roles.length ? policy.roles.filter((r) => u.subject.roles.includes(r)) : [EVERYONE_SET];
    for (const action of policy.actions) {
      permission.push({
        permissionSpecification: permissionRef(policy, action),
        permissionSpecificationSet: setRef(via[0]),
        '@type': 'Permission',
      });
    }
  }
  return {
    id: u.id,
    href: hrefOf(PERMISSION_SET_PATH, u.id),
    description: `The permissions of ${u.name ?? u.id}, from the roles ${[...u.sources.keys()].join(', ') || '(none)'}`,
    user: { role: 'user', securityPrincipal: userRef(u), '@type': 'RelatedSecurityPrincipal' },
    permission,
    '@type': 'PermissionSet',
  };
}

/** The user id a list filter limits the result to, so an administrator's request does not compute every user. */
function onlyUser(query: URLSearchParams, attr: string): string | undefined {
  const v = query.get(attr);
  return v !== null && !v.includes(',') ? v : undefined;
}

export function roleRoutes(): Route[] {
  return [
    ...readOnlyRoutes(
      PARTY_ROLE_PATH,
      ['id', 'name', 'role', 'status', 'engagedParty.id', 'partyRoleSpecification.id'],
      async (ctx) => partyRolesOf(await visibleUsers(ctx, onlyUser(ctx.query, 'engagedParty.id'))),
      async (ctx, id) => {
        const parsed = parsePartyRoleId(id);
        if (!parsed) return undefined;
        const users = await visibleUsers(ctx, parsed.userId);
        return partyRolesOf(users).find((r) => r.id === partyRoleId(parsed.userId, parsed.role));
      },
    ),
    ...readOnlyRoutes(
      PARTY_ROLE_SPECIFICATION_PATH,
      ['id', 'name', 'status'],
      async (ctx) => (await visibleRoles(ctx)).map((r) => toPartyRoleSpecification(ctx.platform, r)),
      async (ctx, id) => ((await visibleRoles(ctx)).includes(id) ? toPartyRoleSpecification(ctx.platform, id) : undefined),
    ),
    ...readOnlyRoutes(
      PERMISSION_SPECIFICATION_PATH,
      ['id', 'name', 'function', 'action'],
      async (ctx) => visiblePermissions(ctx).map(({ policy, action }) => toPermissionSpecification(policy, action)),
      async (ctx, id) => {
        const hit = visiblePermissions(ctx).find(({ policy, action }) => permissionId(policy, action) === id);
        return hit && toPermissionSpecification(hit.policy, hit.action);
      },
    ),
    ...readOnlyRoutes(
      PERMISSION_SPECIFICATION_SET_PATH,
      ['id', 'name', 'involvementRole'],
      async (ctx) => visibleSets(ctx).map((set) => toPermissionSpecificationSet(ctx.platform, set)),
      async (ctx, id) => (visibleSets(ctx).includes(id) ? toPermissionSpecificationSet(ctx.platform, id) : undefined),
    ),
    ...readOnlyRoutes(
      PERMISSION_SET_PATH,
      ['id', 'user.securityPrincipal.id'],
      async (ctx) => (await visibleUsers(ctx, onlyUser(ctx.query, 'user.securityPrincipal.id') ?? onlyUser(ctx.query, 'id'))).map((u) => toPermissionSet(ctx.platform, u)),
      async (ctx, id) => {
        const [u] = await visibleUsers(ctx, id);
        return u && toPermissionSet(ctx.platform, u);
      },
    ),
  ];
}
