// SPDX-License-Identifier: AGPL-3.0-or-later
// Case Management in the web workspace: the case list with its tabs, the case page with the conversation, SLA
// meters and timeline, and the menu entries for accounts, contacts and contracts. Loaded by apps/web/app.js when this
// module is loaded; everything goes through the REST API and therefore through the access-control model.

const OPEN = ['new', 'in_progress', 'awaiting_customer'];

export default function register(kit) {
  const { h, api, toast, errorBox, noAccess, rerender, setQuery, searchBox, pageParams, pager, hasRole, tableMeta, label, display } = kit;
  const { drafts, fmtDate, fmtRelative, statusBadge, slaBadge, slaMeter, recordForm, formView, timelineView, explainPanel, attachmentsPanel } = kit;

  const requester = () => hasRole('customer') && !hasRole('staff');
  kit.nav('case', { order: 10, href: '#/cases', label: () => (requester() ? 'My cases' : 'Cases') });
  kit.nav('case_note', { hidden: true });
  // Requesters see a short menu: their cases, the knowledge base and, for customer administrators, their contacts.
  kit.nav('account', { order: 20, when: () => !requester() });
  kit.nav('contact', { order: 30, when: () => !requester() || hasRole('customer_admin') });
  kit.nav('contract', { order: 40, when: () => !requester() });
  kit.links('case', { list: '#/cases', record: (id) => `#/cases/${id}`, newTitle: 'New case' });
  kit.home('/cases', { table: 'case', priority: 10 });
  // The requester portal (T19): the start page for requesters.
  kit.home('/portal', { table: 'case', priority: 20, when: requester });
  kit.page('portal', () => (tableMeta('case') ? portalHome() : noAccess()));
  kit.refFilter('case.assigned_to', { kind: 'staff' });
  // Customers start a new case at normal priority.
  kit.newDefaults('case', (row) => {
    if (hasRole('customer')) row.priority = '3';
  });
  kit.page('cases', (parts, query) => {
    if (!tableMeta('case')) return noAccess();
    if (parts[0] === 'new') return formView('case', null);
    if (parts[0]) return caseDetail(parts[0]);
    return caseList(query);
  });

  async function caseList(query) {
    const t = tableMeta('case');
    if (!t) return noAccess();
    const staff = hasRole('staff');
    const view = query.get('view') || 'open';
    const q = query.get('q') || '';
    const tabs = [['open', 'Open'], ...(staff ? [['mine', 'My cases'], ['groups', 'My groups']] : []), ['all', 'All']];
    const filters = {
      open: { status: { $in: OPEN } },
      mine: { assigned_to: '$user.id', status: { $in: OPEN } },
      groups: { assignment_group: { $in: '$user.groups' }, status: { $in: OPEN } },
      all: null,
    };
    const params = new URLSearchParams({ ...pageParams(query, 100), sort: 'updated_at', order: 'desc' });
    if (filters[view]) params.set('filter', JSON.stringify(filters[view]));
    if (q) params.set('q', q);
    const data = await api('GET', `/api/t/case?${params}`);
    const cols = ['number', 'subject', 'account', 'priority', 'status', 'assigned_to', 'response_sla', 'resolution_sla', 'updated_at'].filter(
      (f) => t.readable.includes(f),
    );

    const cell = (row, f) => {
      if (f === 'status') return statusBadge('case', row);
      if (f === 'response_sla' || f === 'resolution_sla') return slaBadge(row[f], true);
      if (f === 'priority') return h('span', { class: `prio prio-${row.priority}` }, display('case', row, f));
      if (f === 'updated_at') return h('span', { class: 'muted', title: fmtDate(row.updated_at) }, fmtRelative(row.updated_at));
      if (f === 'subject') return h('span', {}, row.subject, row.confidential ? h('span', { class: 'badge conf' }, 'confidential') : null);
      return display('case', row, f);
    };

    return h(
      'section',
      {},
      h(
        'div',
        { class: 'page-head' },
        h('h1', {}, staff ? 'Cases' : 'My cases', h('span', { class: 'count' }, data.total)),
        t.canCreate ? h('a', { class: 'button primary', href: '#/cases/new' }, 'New case') : null,
      ),
      h(
        'div',
        { class: 'toolbar' },
        h('div', { class: 'tabs' }, tabs.map(([key, text]) => h('button', { class: key === view ? 'tab active' : 'tab', onclick: () => setQuery('view', key) }, text))),
        searchBox(q),
      ),
      data.rows.length
        ? h(
            'table',
            { class: 'list' },
            h('thead', {}, h('tr', {}, cols.map((f) => h('th', {}, label('case', f))))),
            h(
              'tbody',
              {},
              data.rows.map((row) =>
                h('tr', { class: 'clickable', onclick: () => (location.hash = `#/cases/${row.id}`) }, cols.map((f) => h('td', { class: `c-${f}` }, cell(row, f)))),
              ),
            ),
          )
        : h('div', { class: 'empty' }, 'No cases found.'),
      pager(data),
    );
  }

  async function caseDetail(id) {
    const noteMeta = tableMeta('case_note');
    const [row, notes, timeline] = await Promise.all([
      api('GET', `/api/t/case/${encodeURIComponent(id)}`),
      noteMeta
        ? loadNotes(id)
        : { rows: [], total: 0 },
      api('GET', `/api/t/case/${encodeURIComponent(id)}/timeline`),
    ]);
    const t = tableMeta('case');
    const sideFields = ['status', 'priority', 'category', 'channel', 'account', 'contact', 'contract', 'assignment_group', 'assigned_to', 'confidential', 'sla_policy'].filter(
      (f) => f in row,
    );
    // Customers can only change the status to close or reopen a resolved case (the API enforces this).
    const sideWritable = !hasRole('staff') && row.status !== 'resolved' ? row._access.write.filter((f) => f !== 'status') : row._access.write;
    const form = await recordForm('case', row, sideFields, sideWritable, async (changes) => {
      await api('PATCH', `/api/t/case/${encodeURIComponent(id)}`, changes);
      toast('Saved');
      rerender();
    });
    const mainForm = await recordForm('case', row, ['subject', 'description', 'resolution_notes'].filter((f) => f in row), row._access.write, async (changes) => {
      await api('PATCH', `/api/t/case/${encodeURIComponent(id)}`, changes);
      toast('Saved');
      rerender();
    });

    return h(
      'section',
      {},
      requester() ? h('a', { class: 'back', href: '#/portal' }, '← My requests') : h('a', { class: 'back', href: '#/cases' }, '← Cases'),
      h(
        'div',
        { class: 'page-head' },
        h('h1', {}, h('span', { class: 'mono' }, row.number), ' ', row.subject),
        h('div', { class: 'head-badges' }, statusBadge('case', row), row.confidential ? h('span', { class: 'badge conf' }, 'confidential') : null),
      ),
      requester() && row.status === 'awaiting_customer'
        ? h('p', { class: 'card portal-notice', role: 'status' }, 'We are waiting for your reply. Answer below in the conversation.')
        : null,
      requester() && row.status === 'resolved'
        ? h('p', { class: 'card portal-notice', role: 'status' }, 'This case is resolved. Close it if you agree, or reply below if the problem is not solved.')
        : null,
      h(
        'div',
        { class: 'detail' },
        h(
          'div',
          { class: 'main-col' },
          h('div', { class: 'card' }, h('h2', {}, 'Case'), mainForm),
          h('div', { class: 'card' }, h('h2', {}, 'Conversation'), notesView(id, notes)),
          h('div', { class: 'card' }, h('h2', {}, 'Files'), attachmentsPanel('case', id, row._access.write.length > 0)),
          h('div', { class: 'card' }, h('h2', {}, 'Timeline'), timelineView('case', row, timeline)),
        ),
        h(
          'aside',
          { class: 'side-col' },
          'response_sla' in row || 'resolution_sla' in row
            ? h(
                'div',
                { class: 'card' },
                h('h2', {}, 'SLA'),
                slaMeter('Response', row.response_sla),
                slaMeter('Resolution', row.resolution_sla),
                row.sla_policy && row._refs.sla_policy ? h('p', { class: 'muted small' }, `Policy: ${row._refs.sla_policy}`) : null,
              )
            : null,
          h('div', { class: 'card' }, h('h2', {}, 'Details'), form),
          h('div', { class: 'card' }, h('h2', {}, 'Access'), explainPanel('case', id)),
        ),
      ),
    );
  }


  /** Plain-language status for requesters. */
  const REQUESTER_STATUS = {
    new: 'Received',
    in_progress: 'We are working on it',
    awaiting_customer: 'Waiting for your reply',
    resolved: 'Resolved',
    closed: 'Closed',
    cancelled: 'Cancelled',
  };

  /**
   * The requester portal: search the knowledge base, report a new problem, and follow your own requests. Every
   * list comes from the REST API, so a requester sees exactly what the Case Management policies allow.
   */
  async function portalHome() {
    const me = kit.me();
    const [open, closed] = await Promise.all([
      api('GET', `/api/t/case?${new URLSearchParams({ filter: JSON.stringify({ status: { $in: [...OPEN, 'resolved'] } }), sort: 'updated_at', order: 'desc', limit: '50' })}`),
      api('GET', `/api/t/case?${new URLSearchParams({ filter: JSON.stringify({ status: { $in: ['closed', 'cancelled'] } }), sort: 'updated_at', order: 'desc', limit: '10' })}`),
    ]);
    const caseItem = (row) =>
      h(
        'li',
        { class: `portal-case ${row.status === 'awaiting_customer' ? 'attention' : ''}` },
        h('a', { href: `#/cases/${encodeURIComponent(row.id)}` }, h('span', { class: 'mono' }, row.number), ' ', row.subject),
        h(
          'div',
          { class: 'muted' },
          h('span', { class: `portal-status s-${row.status}` }, REQUESTER_STATUS[row.status] ?? display('case', row, 'status')),
          ' · updated ',
          h('time', { datetime: row.updated_at, title: fmtDate(row.updated_at) }, fmtRelative(row.updated_at)),
        ),
      );
    const kb = tableMeta('kb_article') ? knowledgeSearch() : null;
    return h(
      'section',
      { class: 'portal' },
      h('div', { class: 'page-head' }, h('h1', {}, `Hello${me?.name ? `, ${me.name.split(' ')[0]}` : ''}`)),
      h(
        'div',
        { class: 'portal-grid' },
        h(
          'div',
          { class: 'card' },
          h('h2', {}, 'How can we help?'),
          kb,
          h('p', {}, kb ? 'Did not find an answer? Tell us what is going on.' : 'Tell us what is going on and we will get back to you.'),
          tableMeta('case').canCreate ? h('a', { class: 'button primary', href: '#/cases/new' }, 'Report a problem or ask a question') : null,
        ),
        h(
          'div',
          { class: 'card' },
          h('h2', { id: 'portal-open' }, 'Your open requests', h('span', { class: 'count' }, open.total)),
          open.rows.length
            ? h('ul', { class: 'portal-list', 'aria-labelledby': 'portal-open' }, open.rows.map(caseItem))
            : h('p', { class: 'muted' }, 'You have no open requests.'),
          closed.rows.length
            ? h(
                'details',
                {},
                h('summary', {}, 'Recently closed'),
                h('ul', { class: 'portal-list' }, closed.rows.map(caseItem)),
              )
            : null,
          h('p', {}, h('a', { href: '#/cases?view=all' }, 'All your requests')),
        ),
      ),
    );
  }

  /** Search box over the published articles this requester may read (the knowledge module's own policies). */
  function knowledgeSearch() {
    const results = h('div', { 'aria-live': 'polite' });
    const input = h('input', { type: 'search', id: 'portal-kb', placeholder: 'For example: reset password', autocomplete: 'off' });
    const form = h(
      'form',
      {
        role: 'search',
        class: 'portal-search',
        onsubmit: async (ev) => {
          ev.preventDefault();
          const q = input.value.trim();
          if (!q) return results.replaceChildren();
          try {
            const r = await api('GET', `/api/t/kb_article?${new URLSearchParams({ q, limit: '8', sort: 'updated_at', order: 'desc' })}`);
            results.replaceChildren(
              r.rows.length
                ? h('ul', { class: 'portal-list' }, r.rows.map((a) => h('li', {}, h('a', { href: `#/kb/${encodeURIComponent(a.id)}` }, a.title))))
                : h('p', { class: 'muted' }, 'No articles found.'),
            );
          } catch (e) {
            results.replaceChildren(errorBox(e));
          }
        },
      },
      h('label', { for: 'portal-kb' }, 'Search the knowledge base'),
      h('div', { class: 'portal-search-row' }, input, h('button', {}, 'Search')),
    );
    return h('div', {}, form, results);
  }

  /** The newest messages first, so the latest ones always show; `offset` skips the ones already loaded. */
  const loadNotes = (caseId, offset = 0) =>
    api('GET', `/api/t/case_note?${new URLSearchParams({ filter: JSON.stringify({ case: caseId }), sort: 'created_at', order: 'desc', limit: '200', offset: String(offset) })}`);

  function notesView(caseId, first) {
    const meta = tableMeta('case_note');
    const loaded = new Map(first.rows.map((n) => [n.id, n])); // newest first; by id, as new messages shift the offset
    let total = first.total;
    const earlier = h('button', {
      type: 'button',
      onclick: async () => {
        earlier.disabled = true;
        try {
          const more = await loadNotes(caseId, loaded.size);
          for (const n of more.rows) if (!loaded.has(n.id)) loaded.set(n.id, n);
          total = more.total;
          draw();
        } catch (e) {
          toast(e.message);
        }
        earlier.disabled = false;
      },
    });
    const list = h('div', { class: 'notes' });
    const draw = () => {
      const notes = [...loaded.values()].reverse();
      const left = total - notes.length;
      earlier.textContent = `Show earlier messages (${left})`;
      list.replaceChildren(
        ...(left > 0 ? [earlier] : []),
        ...(notes.length ? notes.map(noteItem) : [h('p', { class: 'muted' }, 'No messages yet.')]),
      );
    };
    const noteItem = (n) =>
            h(
              'div',
              { class: `note ${n.kind === 'work_note' ? 'work' : ''}` },
              h(
                'div',
                { class: 'note-head' },
                h('strong', {}, n._refs?.created_by || 'Unknown'),
                n.kind === 'work_note' ? h('span', { class: 'badge work' }, 'Internal note') : null,
                h('span', { class: 'muted', title: fmtDate(n.created_at) }, fmtRelative(n.created_at)),
              ),
              h('div', { class: 'note-body' }, n.body),
            );
    draw();
    if (!meta?.canCreate) return list;
    const canKind = meta.createFields.includes('kind');
    const placeholder = canKind ? 'Write a reply to the customer or an internal note…' : 'Write a reply…';
    const body = h('textarea', { rows: 3, placeholder, 'aria-label': canKind ? 'Reply or internal note' : 'Your reply' });
    const kind = canKind
      ? h('select', { 'aria-label': 'Kind of message' }, h('option', { value: 'comment' }, 'Reply (visible to customer)'), h('option', { value: 'work_note' }, 'Internal note'))
      : null;
    // Keep what was typed together with its kind: an internal note must never come back as a reply to the customer.
    const draftKey = `case_note/${caseId}`;
    const draft = drafts.get(draftKey);
    if (draft && draft.kind === (kind ? draft.kind : null)) {
      body.value = draft.text;
      if (kind) kind.value = draft.kind;
    }
    const keepDraft = () => (body.value.trim() ? drafts.set(draftKey, { text: body.value, kind: kind?.value ?? null }) : drafts.remove(draftKey));
    body.addEventListener('input', keepDraft);
    kind?.addEventListener('change', keepDraft);
    const err = h('div');
    const form = h(
      'form',
      {
        class: 'composer',
        onsubmit: async (ev) => {
          ev.preventDefault();
          if (!body.value.trim()) return;
          try {
            await api('POST', '/api/t/case_note', { case: caseId, body: body.value, ...(kind ? { kind: kind.value } : {}) });
            drafts.remove(draftKey);
            toast('Posted');
            rerender();
          } catch (e) {
            err.replaceChildren(errorBox(e));
          }
        },
      },
      body,
      h('div', { class: 'composer-actions' }, kind, h('button', { class: 'primary' }, 'Post')),
      err,
    );
    return h('div', {}, list, form);
  }
}
