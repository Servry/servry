// SPDX-License-Identifier: AGPL-3.0-or-later
// T30: an AI agent works as its own kind of user. Its changes are marked as an agent's in the timeline and in
// CloudEvents; it gets no permissions of its own.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform, SYSTEM_SUBJECT, coreModule } from '@servry/core';
import { testDb } from './helpers/db.ts';

async function setup(t: { after: (fn: () => unknown) => void }) {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule], events: { enabled: true } });
  t.after(() => p.close());
  await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-admin', name: 'Admin Example', kind: 'staff', roles: ['admin'] });
  await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-bot', name: 'Triage agent', kind: 'staff', roles: ['admin'], actor_type: 'agent' });
  await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-idle', name: 'Agent without roles', kind: 'staff', actor_type: 'agent' });
  return p;
}

const outbox = async (p: Platform, subject: string) =>
  (await p.store.all(`SELECT "payload" FROM "_outbox" WHERE "subject" = ? ORDER BY "seq"`, [subject])).map(
    (r) => JSON.parse(String(r.payload)) as { type: string; data: Record<string, unknown> },
  );

test('changes by an agent user are marked as an agent in the timeline and in CloudEvents', async (t) => {
  const p = await setup(t);
  const bot = (await p.subjectFor('u-bot'))!;
  const admin = (await p.subjectFor('u-admin'))!;
  assert.equal(bot.actorType, 'agent');
  assert.equal(admin.actorType, 'person');

  const g = await p.records.create({ ...bot, via: 'mcp' }, 'group', { name: 'Triage' });
  await p.records.update(admin, 'group', g.id, { description: 'Checked by a person' });

  const timeline = await p.records.timeline(admin, 'group', g.id);
  assert.deepEqual(
    timeline.map((e) => [e.kind, e.actor, e.data.actor_type ?? null, e.data.via ?? null]),
    [
      ['created', 'u-bot', 'agent', 'mcp'],
      ['updated', 'u-admin', null, null],
    ],
  );
  const events = await outbox(p, `group/${g.id}`);
  assert.deepEqual(
    events.map((e) => [e.type, e.data.actor, e.data.actor_type]),
    [
      ['io.servry.group.created', 'u-bot', 'agent'],
      ['io.servry.group.updated', 'u-admin', 'person'],
    ],
  );
  // System processes carry no actor_type, as before.
  await p.records.update(SYSTEM_SUBJECT, 'group', g.id, { description: 'By the system' });
  assert.equal('actor_type' in (await outbox(p, `group/${g.id}`))[2].data, false);
});

test('an agent user follows the access-control model: without roles it can only do what its kind allows', async (t) => {
  const p = await setup(t);
  const idle = (await p.subjectFor('u-idle'))!;
  await p.records.create(SYSTEM_SUBJECT, 'group', { id: 'g-1', name: 'Support' });
  // Exactly what a staff person without roles may do: read groups, nothing more; no agent-only permissions.
  assert.equal((await p.records.list(idle, 'group', {})).total, 1);
  await assert.rejects(p.records.create(idle, 'group', { name: 'Nope' }));
  await assert.rejects(p.records.update(idle, 'group', 'g-1', { name: 'Nope' }));
});

test('users are people unless marked as an agent', async (t) => {
  const p = await setup(t);
  assert.equal((await p.records.load('user', 'u-admin'))!.actor_type, 'person');
  await assert.rejects(p.records.create(SYSTEM_SUBJECT, 'user', { name: 'Bad', actor_type: 'robot' }));
});
