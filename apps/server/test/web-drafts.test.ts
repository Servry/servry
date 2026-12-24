// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error plain JavaScript without type declarations
import { createDrafts } from '../../web/drafts.js';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test('drafts: kept per user, removed one by one', () => {
  let user = 'a';
  const storage = memoryStorage();
  const drafts = createDrafts(() => storage, () => user);
  drafts.set('case_note/1', { text: 'internal', kind: 'work_note' });
  assert.deepEqual(drafts.get('case_note/1'), { text: 'internal', kind: 'work_note' });
  assert.equal(drafts.get('case_note/2'), null);
  user = 'b';
  assert.equal(drafts.get('case_note/1'), null, 'another user in the same tab does not see it');
  user = 'a';
  drafts.remove('case_note/1');
  assert.equal(drafts.get('case_note/1'), null);
});

test('drafts: signing out removes the drafts of every user and nothing else', () => {
  let user = 'a';
  const storage = memoryStorage();
  const drafts = createDrafts(() => storage, () => user);
  storage.setItem('other', '1');
  drafts.set('x', 1);
  drafts.set('y', 2);
  user = 'b';
  drafts.set('x', 3);
  drafts.clear();
  assert.equal(storage.length, 1);
  assert.equal(storage.getItem('other'), '1');
});

test('drafts: blocked storage or damaged data never breaks the page', () => {
  const blocked = createDrafts(() => {
    throw new Error('SecurityError');
  }, () => 'a');
  blocked.set('x', 1);
  blocked.remove('x');
  blocked.clear();
  assert.equal(blocked.get('x'), null);
  const storage = memoryStorage();
  storage.setItem('servry.draft.a.x', '{');
  assert.equal(createDrafts(() => storage, () => 'a').get('x'), null);
});
