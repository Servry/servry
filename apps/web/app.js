// SPDX-License-Identifier: AGPL-3.0-or-later
// Servry web-UI: plain JavaScript, geen build-stap. Alle data komt via de API, die ook alle rechten afdwingt;
// de UI toont alleen wat de API teruggeeft (velden, rechten en uitleg).

const OPEN = ['new', 'in_progress', 'awaiting_customer'];
const NAV_ORDER = ['case', 'account', 'contact', 'contract', 'sla_policy', 'user', 'group', 'group_member', 'crm_connector'];
const NAV_HIDDEN = ['case_note'];
/** Klanten mogen bijv. medewerkersnamen en SLA-namen lezen (voor weergave), maar hebben er geen menu-item voor nodig. */
const STAFF_ONLY_NAV = ['user', 'sla_policy', 'group', 'group_member'];
const REF_FILTERS = { 'case.assigned_to': { kind: 'staff' }, 'group.manager': { kind: 'staff' } };

const state = {
  user: localStorage.getItem('servry.user'),
  token: localStorage.getItem('servry.token'),
  dev: false,
  users: [],
  meta: null,
  me: null,
};

// ---------- hulpfuncties ----------

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(method, path, body) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  else if (state.user) headers['x-servry-user'] = state.user;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || res.statusText);
    err.status = res.status;
    err.details = data.details;
    throw err;
  }
  return data;
}

const dtf = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const fmtDate = (v) => (v ? dtf.format(new Date(v)) : '—');
function fmtRelative(v) {
  const min = (Date.now() - new Date(v).getTime()) / 60000;
  if (min < 1) return 'just now';
  if (min < 60) return `${Math.round(min)} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  const days = Math.round(min / 1440);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}
function fmtMinutes(m) {
  const a = Math.abs(m);
  const hh = Math.floor(a / 60);
  const mm = a % 60;
  return hh ? `${hh}h${mm ? ` ${mm}m` : ''}` : `${mm}m`;
}

const roles = () => state.me?.subject.roles ?? [];
const hasRole = (r) => roles().includes(r);
const tableMeta = (t) => state.meta?.tables[t];
const fieldMeta = (t, f) => tableMeta(t)?.fields.find((x) => x.name === f) || tableMeta(t)?.computed.find((x) => x.name === f);
const CASE_FIELD_LABELS = {
  number: 'Number', subject: 'Subject', description: 'Description', account: 'Account',
  contact: 'Contact', contract: 'Contract', priority: 'Priority', status: 'Status',
  channel: 'Channel', category: 'Category', assignment_group: 'Assignment group',
  assigned_to: 'Assigned to', confidential: 'Confidential', resolution_notes: 'Resolution notes',
  sla_policy: 'SLA policy', response_due: 'Response due', resolution_due: 'Resolution due',
  first_response_at: 'First response', resolved_at: 'Resolved at', closed_at: 'Closed at',
  sla_paused_at: 'SLA paused since', sla_paused_minutes: 'SLA paused (working minutes)',
  response_sla: 'Response SLA', resolution_sla: 'Resolution SLA', updated_at: 'Updated at',
  created_at: 'Created at', created_by: 'Created by', updated_by: 'Updated by',
};
const CASE_CHOICE_LABELS = {
  status: { new: 'New', in_progress: 'In progress', awaiting_customer: 'Awaiting customer', resolved: 'Resolved', closed: 'Closed', cancelled: 'Cancelled' },
  priority: { 1: '1 - Critical', 2: '2 - High', 3: '3 - Normal', 4: '4 - Low' },
  channel: { portal: 'Portal', email: 'Email', phone: 'Phone', chat: 'Chat', api: 'API' },
  category: { question: 'Question', incident: 'Incident', request: 'Request', billing: 'Billing', complaint: 'Complaint' },
};

function label(table, field) {
  return (table === 'case' && CASE_FIELD_LABELS[field]) || fieldMeta(table, field)?.label || field;
}

function choiceLabel(table, field, choice) {
  return (table === 'case' && CASE_CHOICE_LABELS[field]?.[choice.value]) || choice.label;
}
const shortId = (v) => String(v).slice(0, 8);

function display(t, row, f) {
  const fm = fieldMeta(t, f);
  const v = row[f];
  if (v === null || v === undefined || v === '') return '—';
  if (!fm) return String(v);
  if (fm.type === 'reference') return row._refs?.[f] || shortId(v);
  if (fm.type === 'choice') {
    const choice = fm.choices.find((c) => c.value === v);
    return choice ? choiceLabel(t, f, choice) : v;
  }
  if (fm.type === 'boolean') return v ? uiText('Yes', 'Ja') : uiText('No', 'Nee');
  if (fm.type === 'datetime') return fmtDate(v);
  if (fm.type === 'json') return JSON.stringify(v);
  return String(v);
}

function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2600);
}

function uiText(english, dutch) {
  return document.documentElement.lang === 'en' ? english : dutch;
}

function errorBox(e) {
  const details = e.details?.fields ? Object.values(e.details.fields).filter((x) => typeof x === 'string') : [];
  return h(
    'div',
    { class: 'error' },
    h('strong', {}, e.status === 403 ? uiText('Access denied', 'Geen toestemming') : e.status === 404 ? uiText('Not found', 'Niet gevonden') : uiText('Something went wrong', 'Er ging iets mis')),
    h('div', {}, e.message),
    details.length > 1 ? h('ul', {}, details.map((d) => h('li', {}, d))) : null,
  );
}

const noAccess = () => h('div', { class: 'empty' }, uiText('You do not have access to these records.', 'Je hebt geen toegang tot deze gegevens.'));

const SLA_LABEL = {
  ok: 'On track',
  warning: 'Due soon',
  breached: 'Overdue',
  met: 'Met',
  missed: 'Missed',
  paused: 'Paused',
  none: 'No SLA',
};

function slaBadge(s, compact = false) {
  if (!s || s.status === 'none') return h('span', { class: 'sla sla-none' }, '—');
  let extra = '';
  if (s.status === 'ok' || s.status === 'warning') extra = `${fmtMinutes(s.remaining_minutes)} left`;
  if (s.status === 'breached') extra = `${fmtMinutes(s.remaining_minutes)} overdue`;
  return h(
    'span',
    { class: `sla sla-${s.status}`, title: s.due ? `Deadline: ${fmtDate(s.due)} (${s.percent}% of working time used)` : '' },
    SLA_LABEL[s.status],
    !compact && extra ? h('small', {}, ` · ${extra}`) : null,
  );
}

function statusBadge(t, row) {
  return h('span', { class: `badge st-${row.status}` }, display(t, row, 'status'));
}

// ---------- start en navigatie ----------

async function boot() {
  try {
    state.users = await api('GET', '/api/dev/users');
    state.dev = true;
    if (!state.token && (!state.user || !state.users.some((u) => u.id === state.user))) {
      state.user = (state.users.find((u) => u.roles.includes('agent')) || state.users[0])?.id ?? null;
    }
  } catch {
    state.dev = false;
  }
  if (!state.dev && !state.token) return renderLogin();
  try {
    await loadSession();
  } catch (e) {
    if (e.status === 401) {
      localStorage.removeItem('servry.token');
      state.token = null;
      return renderLogin();
    }
    throw e;
  }
  window.addEventListener('hashchange', route);
  route();
}

async function loadSession() {
  refCache.clear();
  [state.me, state.meta] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/meta')]);
}

function renderLogin() {
  const input = h('input', { type: 'password', placeholder: 'API-token', autocomplete: 'off' });
  document.getElementById('app').replaceChildren(
    h(
      'form',
      {
        class: 'card login',
        onsubmit: (ev) => {
          ev.preventDefault();
          state.token = input.value.trim();
          localStorage.setItem('servry.token', state.token);
          location.reload();
        },
      },
      h('h1', {}, 'Inloggen'),
      h('p', { class: 'muted' }, 'Vraag een beheerder om een API-token.'),
      input,
      h('button', { class: 'primary' }, 'Inloggen'),
    ),
  );
}

function renderWho() {
  const who = document.getElementById('who');
  const roleChips = roles()
    .filter((r) => !['staff', 'customer'].includes(r))
    .map((r) => h('span', { class: 'chip' }, r));
  if (state.dev) {
    const staff = state.users.filter((u) => u.kind === 'staff');
    const customers = state.users.filter((u) => u.kind === 'customer');
    const opt = (u) => h('option', { value: u.id, selected: u.id === state.user }, u.name);
    const select = h(
      'select',
      {
        class: 'user-switch',
        title: uiText('Switch user (development mode)', 'Wissel van gebruiker (ontwikkelmodus)'),
        onchange: async (ev) => {
          state.user = ev.target.value;
          localStorage.setItem('servry.user', state.user);
          await loadSession();
          route();
        },
      },
      h('optgroup', { label: uiText('Staff', 'Medewerkers') }, staff.map(opt)),
      h('optgroup', { label: uiText('Customers', 'Klanten') }, customers.map(opt)),
    );
    who.replaceChildren(h('span', { class: 'dev-flag', title: uiText('Development mode', 'Ontwikkelmodus') }, 'dev'), select, ...roleChips);
  } else {
    who.replaceChildren(
      h('span', {}, state.me.subject.name),
      ...roleChips,
      h('button', { class: 'link', onclick: () => (localStorage.removeItem('servry.token'), location.reload()) }, 'Uitloggen'),
    );
  }
}

function renderNav(parts) {
  const hidden = hasRole('staff') ? NAV_HIDDEN : [...NAV_HIDDEN, ...STAFF_ONLY_NAV];
  const tables = Object.keys(state.meta.tables).filter((t) => !hidden.includes(t));
  tables.sort((a, b) => (NAV_ORDER.indexOf(a) + 1 || 99) - (NAV_ORDER.indexOf(b) + 1 || 99));
  const current = parts[0] === 'cases' ? 'case' : parts[0] === 't' ? parts[1] : parts[0];
  const link = (href, text, key) => h('a', { href, class: current === key ? 'active' : '' }, text);
  document.getElementById('nav').replaceChildren(
    ...tables.map((t) => link(t === 'case' ? '#/cases' : `#/t/${t}`, t === 'case' ? uiText('Cases', 'Zaken') : tableMeta(t).label, t)),
    link('#/policies', 'Rechten', 'policies'),
  );
}

function parseHash() {
  const raw = location.hash.slice(1) || '/cases';
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs || '') };
}

async function route() {
  const app = document.getElementById('app');
  const { parts, query } = parseHash();
  document.documentElement.lang = (parts[0] === 'cases' || (parts[0] === 't' && parts[1] === 'case')) ? 'en' : 'nl';
  renderWho();
  renderNav(parts);
  app.replaceChildren(h('div', { class: 'loading' }, uiText('Loading…', 'Laden…')));
  try {
    let view;
    if (parts[0] === 'cases' && parts[1] === 'new') view = await formView('case', null);
    else if (parts[0] === 'cases' && parts[1]) view = await caseDetail(parts[1]);
    else if (parts[0] === 'cases') view = await caseList(query);
    else if (parts[0] === 't' && parts[1] === 'case' && parts[2] && parts[2] !== 'new') {
      location.hash = `#/cases/${parts[2]}`;
      return;
    } else if (parts[0] === 't' && parts[2]) view = await formView(parts[1], parts[2] === 'new' ? null : parts[2]);
    else if (parts[0] === 't' && parts[1]) view = await genericList(parts[1], query);
    else if (parts[0] === 'policies') view = await policiesView();
    else view = h('div', { class: 'empty' }, 'Pagina niet gevonden.');
    app.replaceChildren(view);
  } catch (e) {
    app.replaceChildren(errorBox(e));
  }
}

function setQuery(key, value) {
  const { parts, query } = parseHash();
  if (value) query.set(key, value);
  else query.delete(key);
  const qs = query.toString();
  location.hash = `#/${parts.join('/')}${qs ? `?${qs}` : ''}`;
}

function searchBox(value) {
  const input = h('input', { type: 'search', placeholder: uiText('Search…', 'Zoeken…'), value });
  return h('form', { class: 'search', onsubmit: (ev) => (ev.preventDefault(), setQuery('q', input.value.trim())) }, input);
}

// ---------- zaken ----------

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
  const params = new URLSearchParams({ limit: '100', sort: 'updated_at', order: 'desc' });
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
  );
}

async function caseDetail(id) {
  const noteMeta = tableMeta('case_note');
  const [row, notes, timeline] = await Promise.all([
    api('GET', `/api/t/case/${encodeURIComponent(id)}`),
    noteMeta
      ? api('GET', `/api/t/case_note?${new URLSearchParams({ filter: JSON.stringify({ case: id }), sort: 'created_at', order: 'asc', limit: '200' })}`)
      : { rows: [] },
    api('GET', `/api/t/case/${encodeURIComponent(id)}/timeline`),
  ]);
  const t = tableMeta('case');
  const sideFields = ['status', 'priority', 'category', 'channel', 'account', 'contact', 'contract', 'assignment_group', 'assigned_to', 'confidential', 'sla_policy'].filter(
    (f) => f in row,
  );
  // Klanten kunnen de status alleen wijzigen om een opgeloste zaak te sluiten of te heropenen (de API dwingt dit af).
  const sideWritable = !hasRole('staff') && row.status !== 'resolved' ? row._access.write.filter((f) => f !== 'status') : row._access.write;
  const form = await recordForm('case', row, sideFields, sideWritable, async (changes) => {
    await api('PATCH', `/api/t/case/${encodeURIComponent(id)}`, changes);
    toast(uiText('Saved', 'Opgeslagen'));
    route();
  });
  const mainForm = await recordForm('case', row, ['subject', 'description', 'resolution_notes'].filter((f) => f in row), row._access.write, async (changes) => {
    await api('PATCH', `/api/t/case/${encodeURIComponent(id)}`, changes);
    toast(uiText('Saved', 'Opgeslagen'));
    route();
  });

  return h(
    'section',
    {},
    h('a', { class: 'back', href: '#/cases' }, '← Cases'),
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, h('span', { class: 'mono' }, row.number), ' ', row.subject),
      h('div', { class: 'head-badges' }, statusBadge('case', row), row.confidential ? h('span', { class: 'badge conf' }, 'confidential') : null),
    ),
    h(
      'div',
      { class: 'detail' },
      h(
        'div',
        { class: 'main-col' },
        h('div', { class: 'card' }, h('h2', {}, 'Case'), mainForm),
        h('div', { class: 'card' }, h('h2', {}, 'Conversation'), notesView(id, notes.rows)),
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

function slaMeter(name, s) {
  const pct = s && s.percent !== null ? Math.min(100, s.percent) : 0;
  const bar = h('div', { class: `meter-fill sla-${s?.status ?? 'none'}` });
  bar.style.width = `${pct}%`;
  return h(
    'div',
    { class: 'meter-row' },
    h('div', { class: 'meter-label' }, h('span', {}, name), slaBadge(s)),
    h('div', { class: 'meter' }, bar),
    s?.due ? h('div', { class: 'muted small' }, `Deadline ${fmtDate(s.due)}`) : null,
  );
}

function notesView(caseId, notes) {
  const meta = tableMeta('case_note');
  const list = h(
    'div',
    { class: 'notes' },
    notes.length
      ? notes.map((n) =>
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
          ),
        )
      : h('p', { class: 'muted' }, 'No messages yet.'),
  );
  if (!meta?.canCreate) return list;
  const canKind = meta.createFields.includes('kind');
  const body = h('textarea', { rows: 3, placeholder: canKind ? 'Write a reply to the customer or an internal note…' : 'Write a reply…' });
  const kind = canKind
    ? h('select', {}, h('option', { value: 'comment' }, 'Reply (visible to customer)'), h('option', { value: 'work_note' }, 'Internal note'))
    : null;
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
          toast('Posted');
          route();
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

function timelineView(table, row, entries) {
  if (!entries.length) return h('p', { class: 'muted' }, 'No events yet.');
  const valueText = (f, v) => {
    const fm = fieldMeta(table, f);
    if (fm?.type === 'reference' && v === row[f]) return row._refs?.[f] || shortId(v);
    return display(table, { [f]: v, _refs: {} }, f);
  };
  return h(
    'ol',
    { class: 'timeline' },
    entries
      .slice()
      .reverse()
      .map((e) => {
        const who = e.actor_name || (e.actor === 'system' ? 'System' : 'Someone');
        let what;
        if (e.kind === 'created') what = 'created this case';
        else if (e.kind === 'updated') {
          what = h(
            'ul',
            { class: 'changes' },
            Object.entries(e.data.changes || {}).map(([f, c]) =>
              h('li', {}, h('span', { class: 'muted' }, `${label(table, f)}: `), valueText(f, c.from), ' → ', h('strong', {}, valueText(f, c.to))),
            ),
          );
        } else what = e.kind;
        return h(
          'li',
          {},
          h('div', { class: 'tl-head' }, h('strong', {}, who), ' ', typeof what === 'string' ? what : 'updated', h('span', { class: 'muted' }, ` · ${fmtRelative(e.at)}`)),
          typeof what === 'string' ? null : what,
        );
      }),
  );
}

// ---------- uitleg van rechten ----------

function explainPanel(table, id) {
  const body = h('div', {}, h('p', { class: 'muted small' }, uiText('See which rules determine your access to this record.', 'Bekijk welke regels bepalen wat je met dit record mag.')));
  const userSel = hasRole('admin')
    ? h(
        'select',
        { class: 'small' },
        h('option', { value: '' }, uiText('for myself', 'voor mijzelf')),
        state.users.filter((u) => u.id !== state.me.subject.id).map((u) => h('option', { value: u.id }, `${uiText('for', 'voor')} ${u.name}`)),
      )
    : null;
  const load = async () => {
    body.replaceChildren(h('div', { class: 'loading' }, uiText('Loading…', 'Laden…')));
    try {
      const qs = (action) => new URLSearchParams({ table, id, action, ...(userSel?.value ? { user: userSel.value } : {}) });
      const [read, update] = await Promise.all([api('GET', `/api/access/explain?${qs('read')}`), api('GET', `/api/access/explain?${qs('update')}`)]);
      body.replaceChildren(renderExplain(table, read, true), renderExplain(table, update, false));
    } catch (e) {
      body.replaceChildren(errorBox(e));
    }
  };
  return h('div', {}, h('div', { class: 'explain-controls' }, h('button', { onclick: load }, uiText('Why do I have access?', 'Waarom heb ik toegang?')), userSel), body);
}

function renderExplain(table, e, isRead) {
  const title = isRead ? uiText('Read', 'Lezen') : uiText('Update', 'Wijzigen');
  const who = e.subject.id === state.me.subject.id ? '' : ` (${e.subject.name})`;
  return h(
    'div',
    { class: 'explain' },
    h('div', { class: `explain-head ${e.allowed ? 'ok' : 'no'}` }, `${title}${who}: ${e.allowed ? uiText('allowed', 'toegestaan') : uiText('denied', 'geweigerd')}`),
    h('p', { class: 'small muted' }, e.reason),
    h(
      'ul',
      { class: 'policy-list' },
      e.policies.map((p) =>
        h(
          'li',
          { class: `policy ${p.applies ? (p.effect === 'deny' ? 'deny' : 'allow') : 'skip'}` },
          h(
            'div',
            { class: 'policy-title' },
            h('span', { class: 'mark' }, p.applies ? (p.effect === 'deny' ? '⛔' : '✓') : '·'),
            h('code', {}, p.id),
            p.effect === 'deny' ? h('span', { class: 'badge red' }, uiText('denies', 'weigert')) : null,
          ),
          h('div', { class: 'small muted' }, p.description),
          !p.roleMatch
            ? h('div', { class: 'small' }, `${uiText('Applies only to roles', 'Geldt alleen voor rol')}: ${p.roles.join(', ')}`)
            : p.exempt
              ? h('div', { class: 'small' }, `${uiText('Exempt roles', 'Niet van toepassing door rol')}: ${p.exceptRoles.join(', ')}`)
              : h('ul', { class: 'trace' }, p.trace.map((l) => h('li', { class: `${l.result ? 't-ok' : 't-no'} d${Math.min(l.depth, 4)}` }, l.result ? '✓ ' : '✗ ', l.text))),
        ),
      ),
    ),
    e.allowed && e.fields.length
      ? h('p', { class: 'small' }, h('strong', {}, isRead ? uiText('Visible fields: ', 'Zichtbare velden: ') : uiText('Editable fields: ', 'Wijzigbare velden: ')), e.fields.map((f) => label(table, f)).join(', '))
      : null,
  );
}

// ---------- generieke lijsten en formulieren ----------

function pickColumns(t) {
  const cand = t.fields.filter((f) => !f.system && f.type !== 'json' && f.type !== 'text' && t.readable.includes(f.name)).map((f) => f.name);
  const first = t.display ? [t.display] : [];
  return [...first, ...cand.filter((c) => c !== t.display)].slice(0, 6);
}

async function genericList(table, query) {
  const t = tableMeta(table);
  if (!t) return noAccess();
  const q = query.get('q') || '';
  const params = new URLSearchParams({ limit: '200' });
  if (t.display && t.queryable.includes(t.display)) {
    params.set('sort', t.display);
    params.set('order', 'asc');
  }
  if (q) params.set('q', q);
  const data = await api('GET', `/api/t/${table}?${params}`);
  const cols = pickColumns(t);
  return h(
    'section',
    {},
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, t.label, h('span', { class: 'count' }, data.total)),
      t.canCreate ? h('a', { class: 'button primary', href: `#/t/${table}/new` }, 'Nieuw') : null,
    ),
    t.search.some((f) => t.queryable.includes(f)) ? h('div', { class: 'toolbar' }, h('div'), searchBox(q)) : null,
    data.rows.length
      ? h(
          'table',
          { class: 'list' },
          h('thead', {}, h('tr', {}, cols.map((f) => h('th', {}, label(table, f))))),
          h(
            'tbody',
            {},
            data.rows.map((row) => h('tr', { class: 'clickable', onclick: () => (location.hash = `#/t/${table}/${row.id}`) }, cols.map((f) => h('td', {}, display(table, row, f))))),
          ),
        )
      : h('div', { class: 'empty' }, 'Niets gevonden.'),
  );
}

const refCache = new Map();
async function refOptions(table, filter) {
  const key = `${table}:${JSON.stringify(filter || null)}`;
  if (refCache.has(key)) return refCache.get(key);
  const t = tableMeta(table);
  if (!t) return null;
  const params = new URLSearchParams({ limit: '200' });
  if (t.display && t.queryable.includes(t.display)) {
    params.set('sort', t.display);
    params.set('order', 'asc');
  }
  if (filter) params.set('filter', JSON.stringify(filter));
  let rows;
  try {
    rows = (await api('GET', `/api/t/${table}?${params}`)).rows;
  } catch {
    if (!filter) return null;
    return refOptions(table, null);
  }
  const opts = rows.map((r) => ({ id: r.id, name: t.display ? String(r[t.display] ?? shortId(r.id)) : shortId(r.id) }));
  refCache.set(key, opts);
  return opts;
}

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Invoerveld voor één veld; geeft { el, get } terug. */
async function fieldInput(table, f, row) {
  const v = row[f.name];
  if (f.type === 'boolean') {
    const el = h('input', { type: 'checkbox', checked: !!v });
    return { el, get: () => el.checked };
  }
  if (f.type === 'choice') {
    const el = h(
      'select',
      {},
      f.required ? null : h('option', { value: '' }, '—'),
      f.choices.map((c) => h('option', { value: c.value, selected: c.value === v }, choiceLabel(table, f.name, c))),
    );
    return { el, get: () => el.value || null };
  }
  if (f.type === 'reference') {
    const opts = await refOptions(f.ref, REF_FILTERS[`${table}.${f.name}`]);
    if (!opts) {
      const el = h('input', { type: 'text', value: v ?? '', placeholder: 'ID' });
      return { el, get: () => el.value.trim() || null };
    }
    const list = v && !opts.some((o) => o.id === v) ? [{ id: v, name: row._refs?.[f.name] || shortId(v) }, ...opts] : opts;
    const el = h('select', {}, h('option', { value: '' }, '—'), list.map((o) => h('option', { value: o.id, selected: o.id === v }, o.name)));
    return { el, get: () => el.value || null };
  }
  if (f.type === 'text') {
    const el = h('textarea', { rows: 4 });
    el.value = v ?? '';
    return { el, get: () => el.value };
  }
  if (f.type === 'json') {
    const el = h('textarea', { rows: 5, class: 'mono' });
    el.value = v === null || v === undefined ? '' : JSON.stringify(v, null, 2);
    return {
      el,
      get: () => {
        if (!el.value.trim()) return null;
        try {
          return JSON.parse(el.value);
        } catch {
          throw Object.assign(new Error(`'${f.label}' bevat geen geldige JSON`), { status: 400 });
        }
      },
    };
  }
  if (f.type === 'datetime') {
    const el = h('input', { type: 'datetime-local', value: toLocalInput(v) });
    return { el, get: () => (el.value ? new Date(el.value).toISOString() : null) };
  }
  if (f.type === 'date') {
    const el = h('input', { type: 'date', value: v ?? '' });
    return { el, get: () => el.value || null };
  }
  if (f.type === 'integer' || f.type === 'number') {
    const el = h('input', { type: 'number', value: v ?? '', step: f.type === 'integer' ? '1' : 'any' });
    return { el, get: () => (el.value === '' ? null : Number(el.value)) };
  }
  const el = h('input', { type: 'text', value: v ?? '' });
  return { el, get: () => el.value };
}

/** Formulier: bewerkbare velden als invoer, de rest alleen-lezen. Verstuurt alleen gewijzigde velden. */
async function recordForm(table, row, fields, writable, onSave) {
  const inputs = new Map();
  const rows = [];
  for (const name of fields) {
    const f = fieldMeta(table, name);
    if (!f) continue;
    const editable = writable.includes(name) && !f.system && !tableMeta(table).computed.some((c) => c.name === name);
    let control;
    if (editable) {
      const input = await fieldInput(table, f, row);
      inputs.set(name, input);
      control = input.el;
    } else {
      control = h('div', { class: 'readonly' }, display(table, row, name));
    }
    rows.push(h('label', { class: `field ${f.type === 'text' || f.type === 'json' ? 'wide' : ''}` }, h('span', {}, label(table, name), f.required && editable ? ' *' : ''), control));
  }
  const err = h('div');
  if (!inputs.size) return h('div', { class: 'form' }, rows);
  return h(
    'form',
    {
      class: 'form',
      onsubmit: async (ev) => {
        ev.preventDefault();
        err.replaceChildren();
        try {
          const changes = {};
          for (const [name, input] of inputs) {
            const val = input.get();
            const old = row[name] ?? null;
            if (JSON.stringify(val ?? null) !== JSON.stringify(old) && !(val === '' && old === null)) changes[name] = val;
          }
          if (!Object.keys(changes).length && row.id) return toast(uiText('No changes', 'Geen wijzigingen'));
          await onSave(changes);
        } catch (e) {
          err.replaceChildren(errorBox(e));
        }
      },
    },
    rows,
    err,
    h('div', { class: 'form-actions' }, h('button', { class: 'primary' }, row.id ? uiText('Save', 'Opslaan') : uiText('Create', 'Aanmaken'))),
  );
}

async function formView(table, id) {
  const t = tableMeta(table);
  if (!t) return noAccess();
  const isNew = !id;
  if (isNew && !t.canCreate) return noAccess();
  const row = isNew ? { _refs: {}, _access: { write: t.createFields } } : await api('GET', `/api/t/${table}/${encodeURIComponent(id)}`);
  if (isNew && table === 'case' && hasRole('customer')) row.priority = '3';
  const listHref = table === 'case' ? '#/cases' : `#/t/${table}`;
  const stored = t.fields.map((f) => f.name);
  const fields = isNew
    ? stored.filter((f) => t.createFields.includes(f))
    : [...stored.filter((f) => f in row && !fieldMeta(table, f).system), ...t.computed.map((c) => c.name).filter((f) => f in row)];
  const writable = isNew ? t.createFields : row._access.write;
  const form = await recordForm(table, row, fields, writable, async (changes) => {
    if (isNew) {
      const created = await api('POST', `/api/t/${table}`, changes);
      toast(uiText('Created', 'Aangemaakt'));
      location.hash = table === 'case' ? `#/cases/${created.id}` : `#/t/${table}/${created.id}`;
    } else {
      await api('PATCH', `/api/t/${table}/${encodeURIComponent(id)}`, changes);
      toast(uiText('Saved', 'Opgeslagen'));
      route();
    }
  });
  const systemFields = isNew ? [] : stored.filter((f) => f in row && fieldMeta(table, f).system && row[f] !== null);
  const title = isNew ? (table === 'case' ? 'New case' : `${t.label}: nieuw`) : (t.display && row[t.display]) || shortId(row.id);
  return h(
    'section',
    {},
    h('a', { class: 'back', href: listHref }, `← ${table === 'case' ? 'Cases' : t.label}`),
    h('div', { class: 'page-head' }, h('h1', {}, title), isNew ? null : extraActions(table, row)),
    h(
      'div',
      { class: 'detail' },
      h('div', { class: 'main-col' }, h('div', { class: 'card' }, form)),
      isNew
        ? null
        : h(
            'aside',
            { class: 'side-col' },
            systemFields.length
              ? h(
                  'div',
                  { class: 'card' },
                  h('h2', {}, 'Systeem'),
                  h('dl', { class: 'meta' }, systemFields.map((f) => [h('dt', {}, label(table, f)), h('dd', {}, display(table, row, f))])),
                )
              : null,
            h('div', { class: 'card' }, h('h2', {}, 'Toegang'), explainPanel(table, id)),
          ),
    ),
  );
}

function extraActions(table, row) {
  const out = h('div', { class: 'head-badges' });
  const result = h('div');
  const run = (text, fn) =>
    h(
      'button',
      {
        onclick: async () => {
          try {
            await fn();
          } catch (e) {
            result.replaceChildren(errorBox(e));
          }
        },
      },
      text,
    );
  if (table === 'user' && hasRole('admin') && row.id !== 'system') {
    out.append(
      run('API-token uitgeven', async () => {
        const r = await api('POST', `/api/users/${row.id}/token`);
        result.replaceChildren(h('div', { class: 'card notice' }, h('strong', {}, 'Nieuw token: '), h('code', {}, r.token), h('p', { class: 'small' }, r.note)));
      }),
    );
  }
  if (table === 'crm_connector' && hasRole('admin')) {
    if (row.kind === 'json_rest') {
      out.append(
        run('Nu synchroniseren', async () => {
          const r = await api('POST', `/api/connectors/${row.id}/sync`);
          toast(`Klaar: ${r.created} nieuw, ${r.updated} bijgewerkt`);
          route();
        }),
      );
    }
    out.append(
      run('Nieuw push-token', async () => {
        const r = await api('POST', `/api/connectors/${row.id}/push-token`);
        result.replaceChildren(
          h(
            'div',
            { class: 'card notice' },
            h('strong', {}, 'Push-token: '),
            h('code', {}, r.token),
            h('p', { class: 'small' }, `${r.note} Het CRM post naar ${location.origin}/api/connectors/${row.id}/push met de header Authorization: Bearer <token>.`),
          ),
        );
      }),
    );
  }
  if (row._access?.delete) {
    out.append(
      run('Verwijderen', async () => {
        if (!confirm('Dit record verwijderen? Dit kan niet ongedaan worden gemaakt.')) return;
        await api('DELETE', `/api/t/${table}/${encodeURIComponent(row.id)}`);
        toast('Verwijderd');
        location.hash = table === 'case' ? '#/cases' : `#/t/${table}`;
      }),
    );
  }
  return h('div', {}, out, result);
}

// ---------- beleid ----------

async function policiesView() {
  const list = await api('GET', '/api/access/policies');
  const byTable = new Map();
  for (const p of list) byTable.set(p.table, [...(byTable.get(p.table) || []), p]);
  const tableName = (t) => (t === '*' ? 'Alle tabellen' : tableMeta(t)?.label || t);
  return h(
    'section',
    {},
    h('div', { class: 'page-head' }, h('h1', {}, hasRole('admin') ? 'Alle rechtenregels' : 'Regels die voor jou gelden', h('span', { class: 'count' }, list.length))),
    h(
      'p',
      { class: 'muted intro' },
      'Rechten zijn regels als data: standaard is alles geweigerd, elke regel geeft iets vrij, en een weigerregel wint altijd. ',
      'Dezelfde regel filtert lijsten in de database en controleert losse records, dus wat je in een lijst ziet is precies wat je mag openen.',
    ),
    [...byTable.entries()].map(([table, policies]) =>
      h(
        'div',
        { class: 'card' },
        h('h2', {}, tableName(table)),
        policies.map((p) =>
          h(
            'div',
            { class: 'policy-card' },
            h(
              'div',
              { class: 'policy-title' },
              h('code', {}, p.id),
              h('span', { class: `badge ${p.effect === 'deny' ? 'red' : 'green'}` }, p.effect === 'deny' ? 'weigert' : 'staat toe'),
              p.actions.map((a) => h('span', { class: 'chip' }, a)),
              h('span', { class: 'muted small' }, p.roles.length ? `rollen: ${p.roles.join(', ')}` : 'iedereen'),
              p.exceptRoles.length ? h('span', { class: 'muted small' }, `behalve: ${p.exceptRoles.join(', ')}`) : null,
            ),
            h('div', { class: 'small' }, p.description),
            p.when ? h('pre', { class: 'code' }, `when: ${JSON.stringify(p.when, null, 1)}`) : null,
            p.check ? h('pre', { class: 'code' }, `check: ${JSON.stringify(p.check)}`) : null,
            p.fields && Object.keys(p.fields).length ? h('pre', { class: 'code' }, `fields: ${JSON.stringify(p.fields)}`) : null,
          ),
        ),
      ),
    ),
  );
}

boot().catch((e) => document.getElementById('app').replaceChildren(errorBox(e)));
