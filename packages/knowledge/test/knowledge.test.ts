// SPDX-License-Identifier: AGPL-3.0-or-later
// Knowledge base (T21): who reads and writes articles, search, versions, links to cases and safe Markdown.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform, SYSTEM_SUBJECT, coreModule } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { knowledgeModule } from '../src/index.ts';
import { ALLOWED_TAGS, parseInline, parseMarkdown, safeHref, toDom } from '../web/markdown.js';
import { testDb } from '../../core/test/helpers/db.ts';

async function setup() {
  let now = new Date('2026-12-02T10:00:00Z');
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, knowledgeModule], clock: () => now });
  await p.seed();
  const as = async (id: string) => (await p.subjectFor(id))!;
  const advance = (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000));
  return { p, as, advance };
}

const ids = (rows: { id?: string }[]) => rows.map((r) => r.id).sort();

test('Staff read every article; requesters only published public ones, with fewer fields', async () => {
  const { p, as } = await setup();
  const all = ['kb-p1-escalation', 'kb-portal-password', 'kb-printer-draft'];
  assert.deepEqual(ids((await p.records.list(await as('u-fatima'), 'kb_article', { limit: 200 })).rows), all);
  for (const customer of ['u-pieter', 'u-linda', 'u-eva']) {
    const rows = (await p.records.list(await as(customer), 'kb_article', { limit: 200 })).rows;
    assert.deepEqual(ids(rows), ['kb-portal-password'], customer);
    assert.equal(rows[0].created_by, undefined, 'requesters do not see who wrote it');
  }
  const pieter = await as('u-pieter');
  for (const hidden of ['kb-p1-escalation', 'kb-printer-draft']) {
    await assert.rejects(p.records.get(pieter, 'kb_article', hidden), (e: any) => e.status === 404, hidden);
  }
  // Retiring an article hides it from requesters at once.
  await p.records.update(await as('u-sam'), 'kb_article', 'kb-portal-password', { status: 'retired' });
  assert.equal((await p.records.list(pieter, 'kb_article')).total, 0);
});

test('Staff write articles; requesters cannot, and nobody sets the version', async () => {
  const { p, as, advance } = await setup();
  const fatima = await as('u-fatima');
  const a = await p.records.create(fatima, 'kb_article', { title: 'VPN does not connect', body: 'Restart the client.', audience: 'public' });
  assert.equal(a.status, 'draft');
  assert.equal(a.version, 1);
  assert.equal(a.published_at, null);
  advance(60);
  const published = await p.records.update(fatima, 'kb_article', a.id, { status: 'published' });
  assert.equal(published.published_at, '2026-12-02T11:00:00.000Z');
  assert.equal(published.version, 1, 'publishing does not change the text');
  const edited = await p.records.update(fatima, 'kb_article', a.id, { body: 'Restart the client, then sign in again.' });
  assert.equal(edited.version, 2);
  assert.equal(edited.published_at, published.published_at, 'stays the first publication date');
  await assert.rejects(p.records.update(fatima, 'kb_article', a.id, { version: 9 }), (e: any) => e.status === 403);
  await assert.rejects(p.records.create(await as('u-pieter'), 'kb_article', { title: 'Mine' }), (e: any) => e.status === 403);
  await assert.rejects(p.records.delete(fatima, 'kb_article', a.id), (e: any) => e.status === 403, 'staff retire instead of delete');
});

test('Search goes through the list API, also in the text, within what the user may read', async () => {
  const { p, as } = await setup();
  const search = async (user: string, q: string) => ids((await p.records.list(await as(user), 'kb_article', { q, limit: 200 })).rows);
  assert.deepEqual(await search('u-fatima', 'password'), ['kb-portal-password']);
  assert.deepEqual(await search('u-fatima', 'duty manager'), ['kb-p1-escalation'], 'matches the text, not only the title');
  assert.deepEqual(await search('u-fatima', 'HARDWARE'), ['kb-printer-draft'], 'category, case-insensitive');
  assert.deepEqual(await search('u-pieter', 'duty manager'), [], 'internal articles do not turn up for requesters');
  assert.deepEqual(await search('u-pieter', 'forgot'), ['kb-portal-password']);
});

test('Links between articles and cases follow both records', async () => {
  const { p, as } = await setup();
  const sam = await as('u-sam');
  // case-1 belongs to Pieter's account; case-3 to Eva's.
  await p.records.create(sam, 'kb_article_case', { article: 'kb-p1-escalation', case: 'case-1' });
  await p.records.create(sam, 'kb_article_case', { article: 'kb-portal-password', case: 'case-3' });
  await assert.rejects(
    p.records.create(sam, 'kb_article_case', { article: 'kb-portal-password', case: 'case-1' }),
    (e: any) => e.status === 400 && /already linked/.test(e.message),
  );
  const links = async (user: string) =>
    (await p.records.list(await as(user), 'kb_article_case', { limit: 200 })).rows.map((r) => `${r.article}@${r.case}`).sort();
  assert.deepEqual(await links('u-sam'), ['kb-p1-escalation@case-1', 'kb-portal-password@case-1', 'kb-portal-password@case-3']);
  assert.deepEqual(await links('u-pieter'), ['kb-portal-password@case-1'], 'not the internal article, not the case of another customer');
  assert.deepEqual(await links('u-eva'), ['kb-portal-password@case-3']);
  await assert.rejects(p.records.create(await as('u-pieter'), 'kb_article_case', { article: 'kb-portal-password', case: 'case-1' }), (e: any) => e.status === 403);
  const link = (await p.records.find('kb_article_case', { case: 'case-3' }))[0];
  await assert.rejects(p.records.delete(await as('u-eva'), 'kb_article_case', String(link.id)), (e: any) => e.status === 403);
  await p.records.delete(sam, 'kb_article_case', String(link.id));
  assert.deepEqual(await links('u-eva'), []);
});

test('Markdown: HTML in an article is never interpreted, and only safe links are made', () => {
  const evil = [
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(2)">',
    '[click](javascript:alert(3)) and [data](data:text/html,<b>x</b>) and [ok](https://example.test/a?b=1)',
    '**bold <b>tag</b>** and `<code>`',
  ].join('\n\n');
  const tree = parseMarkdown(evil);
  const tags = new Set<string>();
  const texts: string[] = [];
  const walk = (nodes: any[]) => {
    for (const n of nodes) {
      if (n.type === 'text') texts.push(n.text);
      else {
        tags.add(n.tag);
        walk(n.children);
      }
    }
  };
  walk(tree);
  for (const tag of tags) assert.ok(ALLOWED_TAGS.has(tag), tag);
  assert.ok(!tags.has('script') && !tags.has('img'));
  assert.ok(texts.includes('<script>alert(1)</script>'), 'the script tag is shown as text');
  assert.ok(texts.some((t) => t.includes('[click](javascript:alert(3))')), 'an unsafe link stays text');
  const links = JSON.stringify(tree).match(/"href":"[^"]*"/g);
  assert.deepEqual(links, ['"href":"https://example.test/a?b=1"']);

  // The DOM builder only creates elements and text nodes; it never parses HTML.
  const calls: string[] = [];
  const fake = (tag: string): any => ({ tag, attrs: {} as Record<string, string>, kids: [] as any[], setAttribute(k: string, v: string) { this.attrs[k] = v; }, append(c: any) { this.kids.push(c); } });
  const doc = {
    createElement: (tag: string) => (calls.push(`el:${tag}`), fake(tag)),
    createTextNode: (t: string) => (calls.push('text'), { text: t }),
  };
  const dom = toDom(tree, doc);
  assert.ok(calls.every((c) => c === 'text' || ALLOWED_TAGS.has(c.slice(3))));
  const anchor = dom.flatMap((b: any) => b.kids).find((k: any) => k.tag === 'a');
  assert.deepEqual(anchor.attrs, { href: 'https://example.test/a?b=1', rel: 'noopener noreferrer nofollow', target: '_blank' });
  // A tree built by hand with a forbidden tag or link still gives nothing dangerous.
  const forged = toDom([{ type: 'element', tag: 'script', children: [] }, { type: 'element', tag: 'a', href: 'javascript:x', children: [] }], doc);
  assert.equal(forged[0].text, '');
  assert.deepEqual(forged[1].attrs, { rel: 'noopener noreferrer nofollow', target: '_blank' });
});

test('Markdown: the supported blocks and inline formatting', () => {
  const tree = parseMarkdown('# Title\n\nSome *soft* and **strong** text\non two lines.\n\n- one\n- two\n\n1. first\n2. second\n\n> quoted\n\n```\nraw <b>\n```\n\n---');
  assert.deepEqual(
    tree.map((n: any) => n.tag),
    ['h2', 'p', 'ul', 'ol', 'blockquote', 'pre', 'hr'],
  );
  assert.deepEqual(parseInline('a `b` c'), [{ type: 'text', text: 'a ' }, { type: 'element', tag: 'code', children: [{ type: 'text', text: 'b' }] }, { type: 'text', text: ' c' }]);
  assert.equal((tree[5] as any).children[0].children[0].text, 'raw <b>');
  assert.equal(safeHref('mailto:support@example.test'), 'mailto:support@example.test');
  assert.equal(safeHref('/relative'), null);
  assert.equal(safeHref('JAVASCRIPT:alert(1)'), null);
  assert.deepEqual(parseMarkdown(''), []);
});

test('The demo data links the public article to a case, and the module needs case management', async () => {
  const { p } = await setup();
  assert.equal((await p.records.find('kb_article_case', { case: 'case-1' })).length, 1);
  assert.deepEqual(knowledgeModule.dependsOn, ['core', 'case-management']);
  assert.equal((await p.records.load('kb_article', 'kb-portal-password'))!.published_at, '2026-12-02T10:00:00.000Z');
  assert.ok(SYSTEM_SUBJECT.system);
});
