// SPDX-License-Identifier: AGPL-3.0-or-later
// Knowledge base in the web workspace: the article list with search, and the article page with the Markdown text
// (rendered safely, see markdown.js), its linked cases and, for staff, editing. Everything goes through the REST API.

import { parseMarkdown, toDom } from './markdown.js';

export default function register(kit) {
  const { h, api, toast, errorBox, noAccess, rerender, setQuery, searchBox, pageParams, pager, hasRole, tableMeta, display } = kit;
  const { fmtDate, fmtRelative, recordForm, formView } = kit;

  kit.nav('kb_article', { order: 50, href: '#/kb', label: 'Knowledge' });
  kit.nav('kb_article_case', { hidden: true });
  kit.links('kb_article', { list: '#/kb', record: (id) => `#/kb/${id}`, newTitle: 'New article' });
  kit.page('kb', (parts, query) => {
    if (!tableMeta('kb_article')) return noAccess();
    if (parts[0] === 'new') return formView('kb_article', null);
    if (parts[0]) return article(parts[0], query);
    return list(query);
  });

  const markdown = (source) => h('div', { class: 'markdown' }, toDom(parseMarkdown(source), document));

  async function list(query) {
    const t = tableMeta('kb_article');
    const staff = hasRole('staff');
    const view = query.get('view') || 'published';
    const q = query.get('q') || '';
    const tabs = staff ? [['published', 'Published'], ['draft', 'Drafts'], ['retired', 'Retired'], ['all', 'All']] : [];
    const params = new URLSearchParams({ ...pageParams(query, 50), sort: 'title', order: 'asc' });
    if (view !== 'all') params.set('filter', JSON.stringify({ status: view }));
    if (q) params.set('q', q);
    const data = await api('GET', `/api/t/kb_article?${params}`);
    return h(
      'section',
      {},
      h(
        'div',
        { class: 'page-head' },
        h('h1', {}, 'Knowledge', h('span', { class: 'count' }, data.total)),
        t.canCreate ? h('a', { class: 'button primary', href: '#/kb/new' }, 'New article') : null,
      ),
      h(
        'div',
        { class: 'toolbar' },
        tabs.length
          ? h('div', { class: 'tabs' }, tabs.map(([key, text]) => h('button', { class: key === view ? 'tab active' : 'tab', onclick: () => setQuery('view', key) }, text)))
          : h('div'),
        searchBox(q),
      ),
      data.rows.length
        ? h(
            'table',
            { class: 'list' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Title'), h('th', {}, 'Category'), staff ? h('th', {}, 'Audience') : null, h('th', {}, 'Updated'))),
            h(
              'tbody',
              {},
              data.rows.map((row) =>
                h(
                  'tr',
                  { class: 'clickable', onclick: () => (location.hash = `#/kb/${row.id}`) },
                  h('td', {}, row.title),
                  h('td', {}, row.category ?? '—'),
                  staff ? h('td', {}, display('kb_article', row, 'audience')) : null,
                  h('td', { class: 'muted', title: fmtDate(row.updated_at) }, row.updated_at ? fmtRelative(row.updated_at) : '—'),
                ),
              ),
            ),
          )
        : h('div', { class: 'empty' }, q ? 'No articles match your search.' : 'No articles yet.'),
      pager(data),
    );
  }

  async function article(id, query) {
    const row = await api('GET', `/api/t/kb_article/${encodeURIComponent(id)}`);
    const editing = query.get('edit') === '1' && row._access.write.length > 0;
    const links = tableMeta('kb_article_case')
      ? await api('GET', `/api/t/kb_article_case?${new URLSearchParams({ filter: JSON.stringify({ article: id }), limit: '200' })}`)
      : { rows: [] };
    const linkMeta = tableMeta('kb_article_case');

    let body;
    if (editing) {
      body = await recordForm('kb_article', row, ['title', 'category', 'audience', 'status', 'body'], row._access.write, async (changes) => {
        await api('PATCH', `/api/t/kb_article/${encodeURIComponent(id)}`, changes);
        toast('Saved');
        setQuery('edit', '');
      });
    } else body = row.body ? markdown(row.body) : h('p', { class: 'muted' }, 'This article has no text yet.');

    const caseLinks = h(
      'ul',
      { class: 'plain' },
      links.rows.map((l) =>
        h(
          'li',
          {},
          h('a', { href: `#/cases/${encodeURIComponent(l.case)}` }, l._refs?.case || l.case),
          linkMeta?.canCreate
            ? h(
                'button',
                {
                  class: 'link-button',
                  title: 'Remove the link',
                  onclick: async () => {
                    try {
                      await api('DELETE', `/api/t/kb_article_case/${encodeURIComponent(l.id)}`);
                      rerender();
                    } catch (e) {
                      toast(e.message);
                    }
                  },
                },
                ' ✕',
              )
            : null,
        ),
      ),
    );

    const linkForm = () => {
      const input = h('input', { type: 'text', placeholder: 'Case number, e.g. CS0000001' });
      const err = h('div');
      return h(
        'form',
        {
          class: 'inline-form',
          onsubmit: async (ev) => {
            ev.preventDefault();
            err.replaceChildren();
            try {
              const number = input.value.trim();
              const found = await api('GET', `/api/t/case?${new URLSearchParams({ filter: JSON.stringify({ number }), limit: '1' })}`);
              if (!found.rows.length) throw Object.assign(new Error(`No case ${number} that you can see`), { status: 404 });
              await api('POST', '/api/t/kb_article_case', { article: id, case: found.rows[0].id });
              toast('Linked');
              rerender();
            } catch (e) {
              err.replaceChildren(errorBox(e));
            }
          },
        },
        input,
        h('button', { class: 'button' }, 'Link case'),
        err,
      );
    };

    return h(
      'section',
      {},
      h('a', { class: 'back', href: '#/kb' }, '← Knowledge'),
      h(
        'div',
        { class: 'page-head' },
        h('h1', {}, row.title),
        row._access.write.length && !editing ? h('button', { class: 'button', onclick: () => setQuery('edit', '1') }, 'Edit') : null,
      ),
      h(
        'div',
        { class: 'detail' },
        h('div', { class: 'main-col' }, h('div', { class: 'card' }, body)),
        h(
          'aside',
          { class: 'side-col' },
          h(
            'div',
            { class: 'card' },
            h('dl', { class: 'facts' }, [
              ['Status', 'status' in row ? display('kb_article', row, 'status') : null],
              ['Audience', 'audience' in row ? display('kb_article', row, 'audience') : null],
              ['Category', row.category ?? null],
              ['Version', row.version ?? null],
              ['Published', row.published_at ? fmtDate(row.published_at) : null],
              ['Updated', row.updated_at ? fmtDate(row.updated_at) : null],
            ]
              .filter(([, v]) => v !== null)
              .flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, String(v))])),
          ),
          linkMeta
            ? h('div', { class: 'card' }, h('h3', {}, 'Linked cases'), links.rows.length ? caseLinks : h('p', { class: 'muted' }, 'None.'), linkMeta.canCreate ? linkForm() : null)
            : null,
        ),
      ),
    );
  }
}
