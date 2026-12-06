// SPDX-License-Identifier: AGPL-3.0-or-later
// Contract and access tests for TMF669 Party Role and TMF672 User Roles and Permissions (both read only).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers/server.ts';

const PR = '/tmf-api/partyRoleManagement/v5/partyRole';
const PRS = '/tmf-api/partyRoleManagement/v5/partyRoleSpecification';
const PS = '/tmf-api/rolesAndPermissionsManagement/v5/permissionSet';
const PSPEC = '/tmf-api/rolesAndPermissionsManagement/v5/permissionSpecification';
const PSET = '/tmf-api/rolesAndPermissionsManagement/v5/permissionSpecificationSet';

const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();

test('PartyRole: an administrator sees the roles of every user, with where each role comes from', async (t) => {
  const { call } = await start(t);
  const res = await call(`${PR}?engagedParty.id=u-sam`, { user: 'u-anne' });
  assert.equal(res.status, 200);
  assert.deepEqual(ids(res.json), ['u-sam:agent', 'u-sam:case_manager', 'u-sam:staff']);
  assert.equal(res.headers.get('x-total-count'), '3');
  const agent = res.json.find((r: any) => r.role === 'agent');
  assert.deepEqual(agent, {
    id: 'u-sam:agent',
    href: `${PR}/u-sam%3Aagent`,
    name: 'agent',
    role: 'agent',
    engagedParty: { id: 'u-sam', name: 'Sam Jansen', '@type': 'PartyRef', '@referredType': 'Individual' },
    partyRoleSpecification: { id: 'agent', href: `${PRS}/agent`, name: 'agent', '@type': 'PartyRoleSpecificationRef' },
    status: 'active',
    characteristic: [{ name: 'source', value: 'assigned', valueType: 'string', '@type': 'StringCharacteristic' }],
    '@type': 'PartyRole',
  });
  assert.equal((await call(agent.href, { user: 'u-anne' })).json.id, 'u-sam:agent', 'the href leads to the role');
  const staff = res.json.find((r: any) => r.role === 'staff');
  assert.equal(staff.characteristic[0].value, 'kind');

  // A role added by a module at sign-in (customer_admin for a contact that administers an account).
  const linda = await call(`${PR}?engagedParty.id=u-linda`, { user: 'u-anne' });
  assert.ok(linda.json.some((r: any) => r.role === 'customer_admin' && r.characteristic[0].value === 'module'));

  const all = await call(`${PR}?limit=200`, { user: 'u-anne' });
  const users = new Set(all.json.map((r: any) => r.engagedParty.id));
  for (const u of ['u-anne', 'u-sam', 'u-fatima', 'u-linda', 'u-audit']) assert.ok(users.has(u), u);
  const agents = await call(`${PR}?role=agent&fields=engagedParty`, { user: 'u-anne' });
  assert.deepEqual(agents.json.map((r: any) => r.engagedParty.id).sort(), ['u-fatima', 'u-joris', 'u-sam']);
  assert.deepEqual(Object.keys(agents.json[0]).sort(), ['@type', 'engagedParty', 'href', 'id']);

  const one = await call(`${PR}/u-fatima:agent`, { user: 'u-anne' });
  assert.equal(one.status, 200);
  assert.equal(one.json.engagedParty.id, 'u-fatima');
  assert.equal((await call(`${PR}/u-fatima:admin`, { user: 'u-anne' })).status, 404);
  assert.equal((await call(`${PR}/nonsense`, { user: 'u-anne' })).status, 404);
});

test('PartyRole: an ordinary user only sees their own roles', async (t) => {
  const { call } = await start(t);
  for (const user of ['u-fatima', 'u-linda']) {
    const res = await call(PR, { user });
    assert.equal(res.status, 200);
    assert.ok(res.json.length > 0);
    assert.ok(res.json.every((r: any) => r.engagedParty.id === user), `${user} sees only their own roles`);
  }
  assert.deepEqual(ids((await call(PR, { user: 'u-fatima' })).json), ['u-fatima:agent', 'u-fatima:staff']);
  assert.equal((await call(`${PR}?engagedParty.id=u-sam`, { user: 'u-fatima' })).json.length, 0);
  assert.equal((await call(`${PR}/u-sam:agent`, { user: 'u-fatima' })).status, 404, 'another user is not found');
  assert.equal((await call(`${PR}/u-fatima:agent`, { user: 'u-fatima' })).status, 200);
});

test('PartyRole: login, filters, paging and the API is read only', async (t) => {
  const { call } = await start(t);
  const anon = await call(PR);
  assert.equal(anon.status, 401);
  assert.equal(anon.json['@type'], 'Error');
  assert.equal((await call(`${PR}?engagedParty.name=x`, { user: 'u-anne' })).status, 400, 'unsupported filter');
  assert.equal((await call(`${PR}?sort=name`, { user: 'u-anne' })).status, 400, 'no sorting');
  const page = await call(`${PR}?offset=1&limit=2`, { user: 'u-anne' });
  assert.equal(page.json.length, 2);
  assert.equal(page.headers.get('x-result-count'), '2');
  assert.ok(Number(page.headers.get('x-total-count')) > 2);
  assert.equal((await call(PR, { user: 'u-anne', method: 'POST', body: { name: 'x', engagedParty: { id: 'u-fatima' } } })).status, 405);
  assert.equal((await call(`${PR}/u-fatima:agent`, { user: 'u-anne', method: 'DELETE' })).status, 405);
  assert.equal((await call(PS, { user: 'u-anne', method: 'POST', body: {} })).status, 405);
});

test('PartyRoleSpecification: every role for administrators, their own roles for others', async (t) => {
  const { call } = await start(t);
  const admin = await call(PRS, { user: 'u-anne' });
  const roles = ids(admin.json);
  for (const r of ['admin', 'agent', 'auditor', 'case_manager', 'customer', 'customer_admin', 'scim', 'staff', 'system']) assert.ok(roles.includes(r), r);
  const agent = admin.json.find((r: any) => r.id === 'agent');
  assert.deepEqual(agent.permissionSpecificationSet, [{ id: 'agent', href: `${PSET}/agent`, name: 'agent', '@type': 'PermissionSpecificationSetRef' }]);
  assert.equal(agent['@type'], 'PartyRoleSpecification');

  assert.deepEqual(ids((await call(PRS, { user: 'u-fatima' })).json), ['agent', 'staff']);
  assert.equal((await call(`${PRS}/admin`, { user: 'u-fatima' })).status, 404);
  assert.equal((await call(`${PRS}/agent`, { user: 'u-fatima' })).status, 200);
});

test('PermissionSpecification: one per policy and action, derived from the access-control model', async (t) => {
  const { call, p } = await start(t);
  const all = await call(`${PSPEC}?limit=200`, { user: 'u-anne' });
  assert.equal(all.status, 200);
  const expected = p.access.policies.reduce((n, pol) => n + pol.actions.length, 0);
  assert.equal(Number(all.headers.get('x-total-count')), expected);

  const self = await call(`${PSPEC}/core.user.self:read`, { user: 'u-anne' });
  assert.equal(self.status, 200);
  assert.equal(self.json.function, 'user');
  assert.equal(self.json.action, 'read');
  assert.equal(self.json.description, 'Everyone sees their own user record.');
  const chars = Object.fromEntries(self.json.specificationCharacteristic.map((c: any) => [c.name, c.characteristicValueSpecification[0].value]));
  assert.equal(chars.effect, 'allow');
  assert.equal(chars.module, 'core');
  assert.deepEqual(chars.roles, []);
  assert.deepEqual(chars.condition, { id: '$user.id' });
  assert.deepEqual(chars.readFields, ['id', 'name', 'email', 'kind', 'roles', 'active']);

  // Others see only what applies to them.
  const mine = await call(`${PSPEC}?limit=200&function=case`, { user: 'u-fatima' });
  assert.ok(mine.json.length > 0);
  for (const spec of mine.json) {
    const roles = spec.specificationCharacteristic.find((c: any) => c.name === 'roles').characteristicValueSpecification[0].value;
    assert.ok(roles.length === 0 || roles.includes('agent') || roles.includes('staff'), spec.id);
  }
  assert.equal((await call(`${PSPEC}/core.admin.all:delete`, { user: 'u-fatima' })).status, 404);
  assert.equal((await call(`${PSPEC}/test.case.auditor.read:read`, { user: 'u-audit' })).status, 200);
});

test('PermissionSpecificationSet: the permissions of a role, and those of every signed-in user', async (t) => {
  const { call } = await start(t);
  const admin = await call(`${PSET}/admin`, { user: 'u-anne' });
  assert.equal(admin.status, 200);
  assert.equal(admin.json.involvementRole, 'admin');
  assert.deepEqual(ids(admin.json.permissionSpecification), ['core.admin.all:create', 'core.admin.all:delete', 'core.admin.all:read', 'core.admin.all:update']);
  const everyone = await call(`${PSET}/*`, { user: 'u-fatima' });
  assert.equal(everyone.status, 200);
  assert.ok(everyone.json.permissionSpecification.some((r: any) => r.id === 'core.user.self:read'));
  assert.deepEqual(ids((await call(PSET, { user: 'u-fatima' })).json), ['*', 'agent', 'staff']);
  assert.equal((await call(`${PSET}/admin`, { user: 'u-fatima' })).status, 404);
});

test('PermissionSet: per user, the permissions that follow from their roles', async (t) => {
  const { call } = await start(t);
  const mine = await call(PS, { user: 'u-fatima' });
  assert.equal(mine.status, 200);
  assert.deepEqual(ids(mine.json), ['u-fatima']);
  const set = mine.json[0];
  assert.deepEqual(set.user, {
    role: 'user',
    securityPrincipal: { id: 'u-fatima', name: 'Fatima El Amrani', '@type': 'PartyRef', '@referredType': 'Individual' },
    '@type': 'RelatedSecurityPrincipal',
  });
  const granted = set.permission.map((x: any) => x.permissionSpecification.id);
  assert.ok(granted.includes('core.user.self:read'));
  assert.ok(!granted.includes('core.admin.all:read'), 'no administrator permissions');
  const self = set.permission.find((x: any) => x.permissionSpecification.id === 'core.user.self:read');
  assert.equal(self.permissionSpecificationSet.id, '*');
  assert.equal(self['@type'], 'Permission');

  assert.equal((await call(`${PS}/u-sam`, { user: 'u-fatima' })).status, 404, 'not someone else');
  assert.equal((await call(`${PS}?user.securityPrincipal.id=u-sam`, { user: 'u-fatima' })).json.length, 0);
  const sam = await call(`${PS}/u-sam`, { user: 'u-anne' });
  assert.equal(sam.status, 200);
  assert.ok(sam.json.permission.some((x: any) => x.permissionSpecificationSet.id === 'case_manager'));
  const everyone = await call(`${PS}?limit=200&fields=user`, { user: 'u-anne' });
  assert.ok(everyone.json.length >= 8);
  assert.deepEqual(Object.keys(everyone.json[0]).sort(), ['@type', 'href', 'id', 'user']);
});
