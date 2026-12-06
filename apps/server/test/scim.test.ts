// SPDX-License-Identifier: AGPL-3.0-or-later
// SCIM 2.0 provisioning of users and groups, in the shapes Microsoft Entra ID and Keycloak send.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { SYSTEM_SUBJECT, createServer, issueScimToken } from '@servry/core';
import { createPlatform } from '../src/app.ts';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';

async function start(t: { after: (fn: () => void) => void }) {
  const p = await createPlatform(await testDb());
  await p.seed();
  const token = await issueScimToken(p);
  const server = createServer(p, {});
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const scim = async (method: string, path: string, body?: unknown, auth = token) => {
    const res = await fetch(`${base}/scim/v2${path}`, {
      method,
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/scim+json', accept: 'application/scim+json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, type: res.headers.get('content-type'), location: res.headers.get('location'), json: text ? JSON.parse(text) : null };
  };
  return { p, base, token, scim };
}

const entraUser = (userName: string, extra: Record<string, unknown> = {}) => ({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:User', 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'],
  externalId: `oid-${userName}`,
  userName,
  active: true,
  displayName: 'Noor Hendriks',
  emails: [{ primary: true, type: 'work', value: userName }],
  name: { formatted: 'Noor Hendriks', familyName: 'Hendriks', givenName: 'Noor' },
  ...extra,
});

test('SCIM: only the SCIM token (or an administrator) may use SCIM, with SCIM error bodies', async (t) => {
  const { p, scim } = await start(t);
  const none = await scim('GET', '/Users', undefined, 'wrong');
  assert.equal(none.status, 401);
  assert.deepEqual(none.json, { schemas: [ERROR], status: '401', detail: 'Invalid or expired token' });
  const agent = await p.issueToken('u-fatima');
  const forbidden = await scim('GET', '/Users', undefined, agent);
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.schemas[0], ERROR);
  const admin = await p.issueToken('u-anne');
  assert.equal((await scim('GET', '/ServiceProviderConfig', undefined, admin)).status, 200);
  // The SCIM token is no administrator: the ordinary API only shows what its policies allow.
  const cfg = await scim('GET', '/ServiceProviderConfig');
  assert.equal(cfg.type, 'application/scim+json; charset=utf-8');
  assert.equal(cfg.json.patch.supported, true);
});

test('SCIM Users: create, read, filter, page, replace and the uniqueness error', async (t) => {
  const { p, scim } = await start(t);
  const created = await scim('POST', '/Users', entraUser('noor@example.test'));
  assert.equal(created.status, 201);
  const id = created.json.id;
  assert.match(created.location!, new RegExp(`/scim/v2/Users/${id}$`));
  assert.equal(created.json.userName, 'noor@example.test');
  assert.equal(created.json.externalId, 'oid-noor@example.test');
  assert.equal(created.json.displayName, 'Noor Hendriks');
  assert.deepEqual(created.json.emails, [{ value: 'noor@example.test', type: 'work', primary: true }]);
  assert.equal(created.json.active, true);
  const row = await p.records.load('user', id);
  assert.equal(row!.kind, 'staff');
  assert.deepEqual(row!.roles, []);
  // The timeline names SCIM as the actor.
  const timeline = await p.records.timeline(SYSTEM_SUBJECT, 'user', id);
  assert.equal(timeline.find((e) => e.kind === 'created')!.actor, 'scim');

  const dup = await scim('POST', '/Users', entraUser('noor@example.test'));
  assert.equal(dup.status, 409);
  assert.deepEqual(dup.json, { schemas: [ERROR], status: '409', scimType: 'uniqueness', detail: 'A user with this userName already exists' });

  const byName = await scim('GET', `/Users?filter=${encodeURIComponent('userName eq "noor@example.test"')}`);
  assert.equal(byName.json.totalResults, 1);
  assert.equal(byName.json.Resources[0].id, id);
  const byExternal = await scim('GET', `/Users?filter=${encodeURIComponent('externalId eq "oid-noor@example.test"')}`);
  assert.equal(byExternal.json.Resources[0].id, id);
  assert.equal((await scim('GET', `/Users?filter=${encodeURIComponent('userName eq "nobody@example.test"')}`)).json.totalResults, 0);
  const bad = await scim('GET', `/Users?filter=${encodeURIComponent('userName sw "n"')}`);
  assert.equal(bad.status, 400);
  assert.equal(bad.json.scimType, 'invalidFilter');

  // Paging over the demo users plus Noor; the system users never appear.
  const all = await scim('GET', '/Users?startIndex=1&count=3');
  assert.equal(all.json.itemsPerPage, 3);
  assert.equal(all.json.startIndex, 1);
  const total = all.json.totalResults;
  const seen = new Set<string>();
  for (let i = 1; i <= total; i += 3) for (const r of (await scim('GET', `/Users?startIndex=${i}&count=3`)).json.Resources) seen.add(r.id);
  assert.equal(seen.size, total);
  assert.ok(!seen.has('scim') && !seen.has('system'));
  assert.equal((await scim('GET', '/Users?count=0')).json.Resources.length, 0);

  const put = await scim('PUT', `/Users/${id}`, entraUser('noor.h@example.test', { displayName: 'Noor Hendriks-de Wit', emails: [] }));
  assert.equal(put.status, 200);
  assert.equal(put.json.userName, 'noor.h@example.test');
  assert.equal(put.json.displayName, 'Noor Hendriks-de Wit');
  assert.deepEqual(put.json.emails, []);
  assert.equal((await scim('GET', '/Users/does-not-exist')).status, 404);
});

test('SCIM Users: PATCH in the shapes of Entra ID and Keycloak, and deactivation blocks access at once', async (t) => {
  const { p, base, scim } = await start(t);
  const { json: u } = await scim('POST', '/Users', entraUser('sam.k@example.test'));
  const apiToken = await p.issueToken(u.id);
  const me = () => fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${apiToken}` } });
  assert.equal((await me()).status, 200);

  // Entra: capitalised ops, string booleans, filtered email path, given and family name separately.
  const entra = await scim('PATCH', `/Users/${u.id}`, {
    schemas: [PATCH],
    Operations: [
      { op: 'Replace', path: 'emails[type eq "work"].value', value: 'sam.kok@example.test' },
      { op: 'Replace', path: 'name.givenName', value: 'Sam' },
      { op: 'Replace', path: 'name.familyName', value: 'Kok' },
      { op: 'Add', path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department', value: 'Support' },
    ],
  });
  assert.equal(entra.status, 200);
  assert.equal(entra.json.displayName, 'Sam Kok');
  assert.equal(entra.json.emails[0].value, 'sam.kok@example.test');

  // Keycloak-style: replace without a path.
  const kc = await scim('PATCH', `/Users/${u.id}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { displayName: 'Sam K.', externalId: 'kc-1' } }] });
  assert.equal(kc.json.displayName, 'Sam K.');
  assert.equal(kc.json.externalId, 'kc-1');

  const off = await scim('PATCH', `/Users/${u.id}`, { schemas: [PATCH], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
  assert.equal(off.json.active, false);
  assert.equal((await me()).status, 401, 'deactivated users lose access immediately');

  const wrong = await scim('PATCH', `/Users/${u.id}`, { Operations: [] });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.scimType, 'invalidSyntax');
  const noTarget = await scim('PATCH', `/Users/${u.id}`, { schemas: [PATCH], Operations: [{ op: 'remove' }] });
  assert.equal(noTarget.json.scimType, 'noTarget');
});

test('SCIM: never touches system users, administrators roles or tokens', async (t) => {
  const { scim } = await start(t);
  assert.equal((await scim('GET', '/Users/system')).status, 404);
  assert.equal((await scim('GET', '/Users/scim')).status, 404);
  const anne = await scim('GET', '/Users/u-anne');
  assert.equal(anne.status, 200);
  assert.equal(anne.json.roles, undefined);
  // Roles are not a SCIM attribute here: a PATCH without path ignores them.
  const r = await scim('PATCH', '/Users/u-anne', { schemas: [PATCH], Operations: [{ op: 'replace', value: { roles: [{ value: 'admin' }] } }] });
  assert.equal(r.status, 200);
});

test('SCIM Groups: create with members, PATCH members the Entra way, rename, filter and delete', async (t) => {
  const { p, scim } = await start(t);
  const { json: a } = await scim('POST', '/Users', entraUser('a@example.test'));
  const { json: b } = await scim('POST', '/Users', entraUser('b@example.test'));
  const created = await scim('POST', '/Groups', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], displayName: 'Helpdesk', externalId: 'g-oid-1', members: [{ value: a.id }] });
  assert.equal(created.status, 201);
  const gid = created.json.id;
  assert.deepEqual(created.json.members.map((m: { value: string }) => m.value), [a.id]);

  const add = await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'Add', path: 'members', value: [{ value: b.id }] }] });
  assert.equal(add.status, 200);
  assert.deepEqual(add.json.members.map((m: { value: string }) => m.value).sort(), [a.id, b.id].sort());
  // The user resource lists the group, and the subject has it.
  assert.deepEqual((await scim('GET', `/Users/${b.id}`)).json.groups.map((g: { value: string }) => g.value), [gid]);
  assert.ok((await p.subjectFor(b.id))!.groups.includes(gid));

  const remove = await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'Remove', path: `members[value eq "${a.id}"]` }] });
  assert.deepEqual(remove.json.members.map((m: { value: string }) => m.value), [b.id]);
  const removeList = await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'Remove', path: 'members', value: [{ value: b.id }] }] });
  assert.deepEqual(removeList.json.members, []);

  const rename = await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'Replace', path: 'displayName', value: 'Helpdesk NL' }] });
  assert.equal(rename.json.displayName, 'Helpdesk NL');
  const byName = await scim('GET', `/Groups?filter=${encodeURIComponent('displayName eq "Helpdesk NL"')}&excludedAttributes=members`);
  assert.equal(byName.json.totalResults, 1);
  assert.equal(byName.json.Resources[0].members, undefined);

  const badMember = await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'Add', path: 'members', value: [{ value: 'scim' }] }] });
  assert.equal(badMember.status, 400);

  const put = await scim('PUT', `/Groups/${gid}`, { displayName: 'Helpdesk NL', members: [{ value: a.id }, { value: b.id }] });
  assert.equal(put.json.members.length, 2);

  assert.equal((await scim('DELETE', `/Groups/${gid}`)).status, 204);
  assert.equal((await scim('GET', `/Groups/${gid}`)).status, 404);
  assert.equal((await p.records.find('group_member', { group: gid })).length, 0);

  // A group that cases still use keeps existing.
  const used = await scim('DELETE', '/Groups/g-support');
  assert.equal(used.status, 409);
  assert.equal(used.json.scimType, 'mutability');
});

test('SCIM: DELETE of a user deactivates them, ends memberships and frees the userName', async (t) => {
  const { p, scim } = await start(t);
  const { json: u } = await scim('POST', '/Users', entraUser('gone@example.test'));
  await scim('POST', '/Groups', { displayName: 'Temp', members: [{ value: u.id }] });
  assert.equal((await scim('DELETE', `/Users/${u.id}`)).status, 204);
  const row = await p.records.load('user', u.id);
  assert.equal(row!.active, false);
  assert.equal(row!.user_name, null);
  assert.equal((await p.records.find('group_member', { user: u.id })).length, 0);
  assert.equal((await scim('POST', '/Users', entraUser('gone@example.test'))).status, 201);
});
