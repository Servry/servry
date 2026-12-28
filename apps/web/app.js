// SPDX-License-Identifier: AGPL-3.0-or-later
// Servry web UI: plain JavaScript, no build step. All data comes through the API, which also enforces all permissions;
// the UI only shows what the API returns (fields, permissions and explanations).
//
// The workspace itself is generic: lists and forms for every table, permission explanations and the rules.
// Modules bring their own pages (for example the case list and case page of Case Management): the workspace imports
// /modules/<name>/index.js for every loaded module that has a web part and passes it the kit at the bottom of this
// file. See apps/web/README.md.

import { createDrafts } from './drafts.js';

/** What the loaded modules added to the workspace (see the kit at the bottom). */
const ext = {
  routes: new Map(), // first hash segment -> async (parts, query) => view
  // Notifications have the bell in the top bar, so they need no menu item.
  nav: new Map([['notification', { hidden: true }]]), // table -> { order, href, label, hidden, staffOnly, when }
  homes: [], // { path, table, priority, when }
  links: new Map(), // table -> { list, record, newTitle }
  actions: new Map(), // table -> [(row, run, result) => nodes]
  refFilters: new Map(), // 'table.field' -> filter
  refSearch: new Map(), // table -> [async (text) => [{ name, detail, pick: async () => id }]]
  newDefaults: new Map(), // table -> (row) => void
  loaded: new Set(),
};

const state = {
  user: localStorage.getItem('servry.user'),
  token: localStorage.getItem('servry.token'),
  dev: false,
  users: [],
  meta: null,
  me: null,
};

const drafts = createDrafts(() => sessionStorage, () => state.me?.subject.id);

// ---------- helpers ----------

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

/** ETag of every record read from the API, so saving can tell whether someone else changed it (see saveRecord). */
const etags = new WeakMap();

async function api(method, path, body, extraHeaders = {}) {
  const headers = { accept: 'application/json', ...extraHeaders };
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
  const etag = res.headers.get('etag');
  if (etag && data && typeof data === 'object') etags.set(data, etag);
  return data;
}

const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Saves changes to a record that was read as `row`. When someone else changed other fields in the meantime, both
 * changes are kept. When they changed a field in `changes`, nothing is saved and the error has `conflict`: the
 * record as it is now and the names of those fields; recordForm shows them and lets the user choose.
 */
async function saveRecord(table, row, changes) {
  const path = `/api/t/${encodeURIComponent(table)}/${encodeURIComponent(row.id)}`;
  let etag = etags.get(row);
  for (let attempt = 0; ; attempt++) {
    try {
      return await api('PATCH', path, changes, etag ? { 'if-match': etag } : {});
    } catch (e) {
      if (e.status !== 412) throw e;
      const current = await api('GET', path);
      const fields = Object.keys(changes).filter((f) => !sameValue(current[f], row[f]) && !sameValue(current[f], changes[f]));
      if (fields.length) throw Object.assign(e, { conflict: { current, fields } });
      if (attempt >= 3) throw e;
      etag = etags.get(current);
    }
  }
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
/** A menu label; modules may give a function so the label can follow the signed-in user. */
const navLabel = (t) => {
  const l = ext.nav.get(t)?.label;
  return (typeof l === 'function' ? l() : l) ?? tableMeta(t).label;
};
const hasRole = (r) => roles().includes(r);
const tableMeta = (t) => state.meta?.tables[t];
const fieldMeta = (t, f) => tableMeta(t)?.fields.find((x) => x.name === f) || tableMeta(t)?.computed.find((x) => x.name === f);
function label(table, field) {
  return fieldMeta(table, field)?.label || field;
}

function choiceLabel(table, field, choice) {
  return choice.label;
}

/** Where a table's list and records live: a module page (for example #/cases) or the generic pages. */
const listLink = (table) => ext.links.get(table)?.list ?? `#/t/${table}`;
function recordLink(table, id) {
  const link = ext.links.get(table)?.record;
  return typeof link === 'function' ? link(id) : `#/t/${table}/${id}`;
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
  if (fm.type === 'boolean') return v ? 'Yes' : 'No';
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

function errorBox(e) {
  if (e.status === 401) {
    // The page stays as it is, so whatever was typed can still be read or copied.
    return h('div', { class: 'error' }, h('strong', {}, 'Your session has expired'), h('div', {}, 'Sign in again to continue.'), h('button', { type: 'button', onclick: sessionExpired }, 'Sign in'));
  }
  const details = e.details?.fields ? Object.values(e.details.fields).filter((x) => typeof x === 'string') : [];
  return h(
    'div',
    { class: 'error' },
    h('strong', {}, e.status === 403 ? 'Access denied' : e.status === 404 ? 'Not found' : 'Something went wrong'),
    h('div', {}, e.message),
    details.length > 1 ? h('ul', {}, details.map((d) => h('li', {}, d))) : null,
  );
}

const noAccess = () => h('div', { class: 'empty' }, 'You do not have access to these records.');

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

// ---------- start and navigation ----------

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
  // Outside development mode: an API token, or else the session cookie from single sign-on (OIDC), if any.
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
  await loadModuleParts();
  startNotifications();
}

/** Imports the web part of every loaded module once; a module whose part fails to load does not stop the rest. */
async function loadModuleParts() {
  for (const m of state.meta.modules ?? []) {
    if (!m.web || ext.loaded.has(m.name)) continue;
    ext.loaded.add(m.name);
    try {
      const part = await import(m.web);
      await part.default(kit);
    } catch (e) {
      console.error(`The web part of module ${m.name} could not be loaded`, e);
    }
  }
}

/** Leaves the workspace for the sign-in page, for example when the session cookie or token is no longer valid. */
function sessionExpired() {
  routeSeq++; // a page that is still loading must not replace the sign-in page
  localStorage.removeItem('servry.token');
  state.token = null;
  clearInterval(bell.timer);
  navState.entries = [];
  document.getElementById('nav').replaceChildren();
  document.getElementById('who').replaceChildren();
  return renderLogin(true);
}

async function renderLogin(expired = false) {
  const config = await api('GET', '/api/auth/config').catch(() => ({ oidc: null }));
  const failed = new URLSearchParams(location.search).get('signin') === 'failed';
  const input = h('input', { type: 'password', placeholder: 'API token', autocomplete: 'off' });
  const back = `/${location.hash}`;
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
      h('h1', {}, 'Sign in'),
      expired ? h('p', { role: 'status' }, 'Your session has expired. Sign in again to continue where you were.') : null,
      failed && !expired ? h('div', { class: 'error' }, 'Signing in did not work. Try again, or ask an administrator whether your account is linked to Servry.') : null,
      config.oidc
        ? [
            h('a', { class: 'button primary', href: `${config.oidc.login}?${new URLSearchParams({ return: back })}` }, `Sign in with ${config.oidc.name}`),
            h('p', { class: 'muted' }, 'Or use an API token from an administrator:'),
          ]
        : h('p', { class: 'muted' }, 'Ask an administrator for an API token.'),
      input,
      h('button', { class: config.oidc ? '' : 'primary' }, 'Sign in with token'),
    ),
  );
}

async function signOut() {
  drafts.clear();
  if (state.token) {
    localStorage.removeItem('servry.token');
    return location.reload();
  }
  const r = await api('POST', '/api/auth/logout').catch(() => null);
  if (r?.endSession) location.assign(r.endSession);
  else location.assign('/');
}

// ---------------------------------------------------------------------------------------------------------
// Notifications (T20): a bell with the number of unread notifications; the panel lists the latest ones.

const bell = { unread: 0, items: [], open: false, timer: null, email: null };

async function refreshNotifications() {
  if (!state.me) return;
  try {
    const r = await api('GET', '/api/notifications');
    bell.items = r.items;
    bell.unread = r.unread;
  } catch {
    return;
  }
  renderBell();
}

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && bell.open) {
    bell.open = false;
    renderBell();
    document.querySelector('.bell')?.focus();
  }
});

function startNotifications() {
  if (bell.timer) clearInterval(bell.timer);
  bell.open = false;
  bell.email = null;
  void refreshNotifications();
  bell.timer = setInterval(() => void refreshNotifications(), 60_000);
}

async function openNotification(n) {
  bell.open = false;
  if (!n.read_at) await api('POST', `/api/notifications/${encodeURIComponent(n.id)}/read`).catch(() => null);
  location.hash = recordLink(n.record_table, n.record_id);
  await refreshNotifications();
}

function renderBell() {
  const slot = document.getElementById('bell');
  if (!slot) return;
  const label = bell.unread ? `Notifications, ${bell.unread} unread` : 'Notifications';
  const button = h(
    'button',
    {
      class: 'bell link',
      'aria-label': label,
      'aria-expanded': String(bell.open),
      'aria-controls': 'bell-panel',
      title: label,
      onclick: async () => {
        bell.open = !bell.open;
        if (bell.open && bell.email === null) bell.email = (await api('GET', '/api/notifications/preferences').catch(() => ({ email: false }))).email;
        renderBell();
      },
    },
    '🔔',
    bell.unread ? h('span', { class: 'bell-count', 'aria-hidden': 'true' }, bell.unread > 99 ? '99+' : String(bell.unread)) : null,
  );
  const panel = bell.open
    ? h(
        'div',
        { id: 'bell-panel', class: 'bell-panel card', role: 'region', 'aria-label': 'Notifications' },
        h(
          'div',
          { class: 'bell-head' },
          h('strong', {}, 'Notifications'),
          bell.unread
            ? h('button', { class: 'link', onclick: async () => { await api('POST', '/api/notifications/read-all'); await refreshNotifications(); } }, 'Mark all as read')
            : null,
        ),
        bell.items.length
          ? h(
              'ul',
              { class: 'bell-list' },
              bell.items.map((n) =>
                h(
                  'li',
                  { class: n.read_at ? '' : 'unread' },
                  h('button', { class: 'link', onclick: () => openNotification(n) }, n.title),
                  h('div', { class: 'muted' }, new Date(n.created_at).toLocaleString()),
                ),
              ),
            )
          : h('p', { class: 'muted' }, 'No notifications yet.'),
        hasRole('staff')
          ? h(
              'label',
              { class: 'bell-pref' },
              h('input', {
                type: 'checkbox',
                checked: bell.email === true,
                onchange: async (ev) => {
                  bell.email = (await api('PUT', '/api/notifications/preferences', { email: ev.target.checked })).email;
                  toast(bell.email ? 'Notifications will also be emailed to you' : 'Notifications are no longer emailed');
                },
              }),
              ' Also email my notifications',
            )
          : null,
      )
    : null;
  slot.replaceChildren(button, panel ?? '');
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
        title: 'Switch user (development mode)',
        onchange: async (ev) => {
          state.user = ev.target.value;
          localStorage.setItem('servry.user', state.user);
          await loadSession();
          route();
        },
      },
      h('optgroup', { label: 'Staff' }, staff.map(opt)),
      h('optgroup', { label: 'Customers' }, customers.map(opt)),
    );
    who.replaceChildren(h('span', { id: 'bell', class: 'bell-slot' }), h('span', { class: 'dev-flag', title: 'Development mode' }, 'dev'), select, ...roleChips);
  } else {
    who.replaceChildren(
      h('span', { id: 'bell', class: 'bell-slot' }),
      h('span', {}, state.me.subject.name),
      ...roleChips,
      h('button', { class: 'link', onclick: signOut }, 'Sign out'),
    );
  }
  renderBell();
}

/** Tables in the menu for this user, in the order the modules asked for (tables without an order come last). */
function navTables() {
  const staff = hasRole('staff');
  const visible = Object.keys(state.meta.tables).filter((t) => {
    const n = ext.nav.get(t);
    return !n?.hidden && (staff || !n?.staffOnly) && (!n?.when || n.when());
  });
  return visible.sort((a, b) => (ext.nav.get(a)?.order ?? 1000) - (ext.nav.get(b)?.order ?? 1000));
}

/** Every menu entry for this user: { href, text, group, key }, grouped by the module that owns the table. */
function navEntries() {
  const modules = new Map((state.meta.modules ?? []).map((m) => [m.name, m.label]));
  const groupOf = (t) => {
    const mod = tableMeta(t).module;
    return mod === 'core' ? 'Administration' : (modules.get(mod) ?? mod ?? 'Other');
  };
  return [
    ...(hasRole('staff') && taskTables().length ? [{ href: '#/work', text: 'My work', group: 'Workspace', key: 'work' }] : []),
    ...navTables().map((t) => ({ href: ext.nav.get(t)?.href ?? `#/t/${t}`, text: navLabel(t), group: groupOf(t), key: t })),
    { href: '#/policies', text: 'Permissions', group: 'Workspace', key: 'policies' },
  ];
}

const navState = { entries: [], current: '' };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const navActive = (href) => navState.current === href || navState.current.startsWith(`${href}/`);

/**
 * The top bar shows the menu button and as many menu items as fit on one line; the rest is hidden, never scrolled.
 * The menu button (or Ctrl/Cmd+K) opens every item, grouped per module, with a search field.
 */
function renderNav(parts) {
  navState.current = `#/${parts.join('/')}`;
  navState.entries = navEntries();
  const links = h(
    'div',
    { class: 'nav-links' },
    navState.entries.map((e) => h('a', { href: e.href, class: navActive(e.href) ? 'active' : '', 'aria-current': navActive(e.href) ? 'page' : null }, e.text)),
  );
  const button = h(
    'button',
    { class: 'nav-menu', type: 'button', 'aria-haspopup': 'dialog', title: `All menu items (${isMac ? '⌘' : 'Ctrl+'}K)`, onclick: openMenu },
    h('span', { 'aria-hidden': 'true' }, '☰'),
    ' Menu',
    h('kbd', { 'aria-hidden': 'true' }, isMac ? '⌘K' : 'Ctrl K'),
  );
  document.getElementById('nav').replaceChildren(button, links);
  fitNav();
}

/** Hides the items that would wrap to a second line, so they are neither half visible nor reachable with Tab. */
function fitNav() {
  const links = document.querySelector('#nav .nav-links');
  if (!links) return;
  const items = [...links.children];
  for (const a of items) a.hidden = false;
  if (!items.length || links.offsetParent === null) return;
  const top = items[0].offsetTop;
  let hidden = 0;
  for (const a of items) {
    if (a.offsetTop > top) {
      a.hidden = true;
      hidden++;
    }
  }
  links.classList.toggle('clipped', hidden > 0);
}
new ResizeObserver(() => fitNav()).observe(document.getElementById('nav'));

/** Matches when every word of the query appears in the item, its group or its table name. */
function menuMatches(entry, query) {
  const hay = `${entry.text} ${entry.group} ${entry.key.replaceAll('_', ' ')}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** The menu overview: every item this user can see, grouped per module, with a search field that filters as you type. */
function openMenu() {
  const open = document.querySelector('dialog.menu-dialog');
  if (open) return open.close();
  if (!navState.entries.length) return;
  const dlg = h('dialog', { class: 'menu-dialog', 'aria-label': 'Menu' });
  const results = h('div', { class: 'menu-groups', id: 'menu-results' });
  const input = h('input', {
    type: 'search',
    class: 'menu-search',
    placeholder: 'Search the menu…',
    'aria-label': 'Search the menu',
    'aria-controls': 'menu-results',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const visibleLinks = () => [...results.querySelectorAll('a')];
  const draw = () => {
    const q = input.value.trim();
    const groups = new Map([['Workspace', []]]); // the workspace group first, then the modules in menu order
    for (const e of navState.entries.filter((x) => menuMatches(x, q))) {
      if (!groups.has(e.group)) groups.set(e.group, []);
      groups.get(e.group).push(e);
    }
    for (const [group, items] of groups) if (!items.length) groups.delete(group);
    results.replaceChildren(
      ...(groups.size
        ? [...groups].map(([group, items]) =>
            h(
              'section',
              { class: 'menu-group' },
              h('h2', {}, group),
              h(
                'ul',
                {},
                items.map((e) =>
                  h('li', {}, h('a', { href: e.href, class: navActive(e.href) ? 'active' : '', 'aria-current': navActive(e.href) ? 'page' : null, onclick: () => dlg.close() }, e.text)),
                ),
              ),
            ),
          )
        : [h('p', { class: 'muted menu-empty' }, `Nothing in the menu matches “${q}”.`)]),
    );
  };
  input.addEventListener('input', draw);
  dlg.addEventListener('keydown', (ev) => {
    const links = visibleLinks();
    const i = links.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (ev.key === 'ArrowDown') (links[i + 1] ?? links[0])?.focus();
      else if (i <= 0) input.focus();
      else links[i - 1].focus();
    } else if (ev.key === 'Enter' && document.activeElement === input && links.length) {
      ev.preventDefault();
      dlg.close();
      location.hash = links[0].getAttribute('href');
    }
  });
  // A click on the backdrop closes the menu; Escape closes it natively.
  dlg.addEventListener('click', (ev) => ev.target === dlg && dlg.close());
  dlg.addEventListener('close', () => {
    dlg.remove();
    document.querySelector('#nav .nav-menu')?.focus();
  });
  dlg.append(h('div', { class: 'menu-head' }, input, h('kbd', { class: 'muted' }, 'Esc')), results);
  draw();
  document.body.append(dlg);
  dlg.showModal();
  input.focus();
}

document.addEventListener('keydown', (ev) => {
  if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === 'k' && state.meta) {
    ev.preventDefault();
    openMenu();
  }
});

/** Start page: the home page of a loaded module whose table this user can see, otherwise the first menu item. */
function homePath() {
  const tables = state.meta?.tables ?? {};
  const home = ext.homes.filter((x) => (!x.table || tables[x.table]) && (!x.when || x.when())).sort((a, b) => b.priority - a.priority)[0];
  if (home) return home.path;
  const first = state.meta ? navTables()[0] : null;
  return first ? listLink(first).slice(1) : '/policies';
}

function parseHash() {
  let raw = location.hash.slice(1);
  if (!raw || raw === '/') raw = homePath();
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs || '') };
}

/** Counts page changes, so a page that loads slowly never replaces a page opened after it. */
let routeSeq = 0;

async function route() {
  const mine = ++routeSeq;
  const app = document.getElementById('app');
  const { parts, query } = parseHash();
  renderWho();
  renderNav(parts);
  app.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
  try {
    let view;
    const page = ext.routes.get(parts[0]);
    if (typeof page === 'function') view = await page(parts.slice(1), query);
    else if (parts[0] === 't' && parts[2] && parts[2] !== 'new' && typeof ext.links.get(parts[1])?.record === 'function') {
      location.hash = recordLink(parts[1], parts[2]);
      return;
    } else if (parts[0] === 't' && parts[2]) view = await formView(parts[1], parts[2] === 'new' ? null : parts[2]);
    else if (parts[0] === 't' && parts[1]) view = await genericList(parts[1], query);
    else if (parts[0] === 'policies') view = await policiesView();
    else if (parts[0] === 'work') view = await workView(query);
    else view = h('div', { class: 'empty' }, 'Page not found. The module that provides this page may not be loaded.');
    if (mine === routeSeq) app.replaceChildren(view);
  } catch (e) {
    if (mine !== routeSeq) return;
    if (e.status === 401) return sessionExpired();
    app.replaceChildren(errorBox(e));
  }
}

function setQuery(key, value) {
  const { parts, query } = parseHash();
  // A new search or tab starts at the first page of its results.
  if (key !== 'page') query.delete('page');
  if (value) query.set(key, value);
  else query.delete(key);
  const qs = query.toString();
  location.hash = `#/${parts.join('/')}${qs ? `?${qs}` : ''}`;
}

function searchBox(value) {
  const input = h('input', { type: 'search', placeholder: 'Search…', 'aria-label': 'Search this list', value });
  return h('form', { class: 'search', onsubmit: (ev) => (ev.preventDefault(), setQuery('q', input.value.trim())) }, input);
}

/**
 * A list of records as a table: `heads` are the column headings and `rows` are { href, cells }, with one <td> per
 * heading. The first cell links to the record, so a row works with the keyboard, a screen reader and a new tab; a
 * click elsewhere in the row opens it too. On a narrow screen every row becomes a card, with the heading as a label
 * per value (style.css). The explicit roles keep it a table for screen readers there.
 */
function listTable(heads, rows) {
  const tr = ({ href, cells }) => {
    const row = h('tr', { class: 'clickable', role: 'row' }, cells);
    [...row.children].forEach((td, i) => {
      td.setAttribute('role', 'cell');
      td.dataset.label = heads[i] ?? '';
      if (td.textContent.trim() === '—') td.classList.add('no-value');
    });
    const first = row.firstElementChild;
    if (first.querySelector('a, button')) first.prepend(h('a', { class: 'row-link', href }, 'Open'), ' ');
    else {
      const link = h('a', { class: 'row-link', href });
      link.append(...first.childNodes);
      if (!link.textContent.trim()) link.append('Open');
      first.append(link);
    }
    row.addEventListener('click', (ev) => {
      // Links and buttons in the row do their own work, and selecting text is not a click on the row.
      if (ev.target.closest('a, button') || String(getSelection())) return;
      if (ev.ctrlKey || ev.metaKey) window.open(href, '_blank', 'noopener');
      else location.hash = href;
    });
    return row;
  };
  return h(
    'table',
    { class: 'list', role: 'table' },
    h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, heads.map((text) => h('th', { role: 'columnheader', scope: 'col' }, text)))),
    h('tbody', { role: 'rowgroup' }, rows.map(tr)),
  );
}

/** The page of a list in the query (?page=, counted from 1) as limit and offset for the REST API. */
function pageParams(query, size) {
  const page = Math.max(1, Math.trunc(Number(query.get('page'))) || 1);
  return { limit: String(size), offset: String((page - 1) * size) };
}

/** Range, total and paging buttons for a list response ({ rows, total, limit, offset }); null when it all fits on one page. */
function pager(data) {
  const { total, limit, offset } = data;
  if (offset === 0 && total <= limit) return null;
  const page = Math.floor(offset / limit) + 1;
  const last = Math.max(1, Math.ceil(total / limit));
  const go = (n) => setQuery('page', n > 1 ? String(n) : '');
  const range = data.rows.length ? `${offset + 1}–${offset + data.rows.length} of ${total}` : `0 of ${total}`;
  return h(
    'nav',
    { class: 'pager', 'aria-label': 'Pages' },
    h('span', { class: 'muted' }, range),
    h('button', { class: 'button', disabled: page <= 1, onclick: () => go(1) }, 'First'),
    h('button', { class: 'button', disabled: page <= 1, onclick: () => go(Math.min(page - 1, last)) }, 'Previous'),
    h('button', { class: 'button', disabled: page >= last, onclick: () => go(page + 1) }, 'Next'),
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
        if (e.kind === 'created') what = 'created this record';
        else if (e.kind === 'updated') {
          what = h(
            'ul',
            { class: 'changes' },
            Object.entries(e.data.changes || {}).map(([f, c]) =>
              h('li', {}, h('span', { class: 'muted' }, `${label(table, f)}: `), valueText(f, c.from), ' → ', h('strong', {}, valueText(f, c.to))),
            ),
          );
        } else if (e.kind === 'attachment_added') what = `added the file ${e.data.file_name ?? ''}`;
        else if (e.kind === 'attachment_removed') what = `removed the file ${e.data.file_name ?? ''}`;
        else what = e.kind;
        return h(
          'li',
          {},
          h('div', { class: 'tl-head' }, h('strong', {}, who), e.data?.actor_type === 'agent' ? h('span', { class: 'badge', title: 'Made by an AI agent' }, 'AI agent') : null, ' ', typeof what === 'string' ? what : 'updated', h('span', { class: 'muted' }, ` · ${fmtRelative(e.at)}${e.data?.via === 'mcp' ? ' · via MCP' : ''}`)),
          typeof what === 'string' ? null : what,
        );
      }),
  );
}

// ---------- access explanation ----------

function explainPanel(table, id) {
  const body = h('div', {}, h('p', { class: 'muted small' }, 'See which rules determine your access to this record.'));
  const userSel = hasRole('admin')
    ? h(
        'select',
        { class: 'small' },
        h('option', { value: '' }, 'for myself'),
        state.users.filter((u) => u.id !== state.me.subject.id).map((u) => h('option', { value: u.id }, `for ${u.name}`)),
      )
    : null;
  const load = async () => {
    body.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
    try {
      const qs = (action) => new URLSearchParams({ table, id, action, ...(userSel?.value ? { user: userSel.value } : {}) });
      const [read, update] = await Promise.all([api('GET', `/api/access/explain?${qs('read')}`), api('GET', `/api/access/explain?${qs('update')}`)]);
      body.replaceChildren(renderExplain(table, read, true), renderExplain(table, update, false));
    } catch (e) {
      body.replaceChildren(errorBox(e));
    }
  };
  return h('div', {}, h('div', { class: 'explain-controls' }, h('button', { onclick: load }, 'Why do I have access?'), userSel), body);
}

function renderExplain(table, e, isRead) {
  const title = isRead ? 'Read' : 'Update';
  const who = e.subject.id === state.me.subject.id ? '' : ` (${e.subject.name})`;
  return h(
    'div',
    { class: 'explain' },
    h('div', { class: `explain-head ${e.allowed ? 'ok' : 'no'}` }, `${title}${who}: ${e.allowed ? 'allowed' : 'denied'}`),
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
            p.effect === 'deny' ? h('span', { class: 'badge red' }, 'denies') : null,
          ),
          h('div', { class: 'small muted' }, p.description),
          !p.roleMatch
            ? h('div', { class: 'small' }, `Applies only to roles: ${p.roles.join(', ')}`)
            : p.exempt
              ? h('div', { class: 'small' }, `Exempt roles: ${p.exceptRoles.join(', ')}`)
              : h('ul', { class: 'trace' }, p.trace.map((l) => h('li', { class: `${l.result ? 't-ok' : 't-no'} d${Math.min(l.depth, 4)}` }, l.result ? '✓ ' : '✗ ', l.text))),
        ),
      ),
    ),
    e.allowed && e.fields.length
      ? h('p', { class: 'small' }, h('strong', {}, isRead ? 'Visible fields: ' : 'Editable fields: '), e.fields.map((f) => label(table, f)).join(', '))
      : null,
  );
}

// ---------- attachments ----------

function authHeaders() {
  if (state.token) return { authorization: `Bearer ${state.token}` };
  return state.user ? { 'x-servry-user': state.user } : {};
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Files on a record (GET/POST /api/t/<table>/<id>/attachments). Who may read the record sees them; who may change it
 * adds and removes them. Downloads go through fetch, so the sign-in header travels along, and are saved as files.
 */
function attachmentsPanel(table, id, canWrite) {
  const base = `/api/t/${encodeURIComponent(table)}/${encodeURIComponent(id)}/attachments`;
  const box = h('div', {}, h('p', { class: 'muted small' }, 'Loading…'));
  const download = async (a) => {
    const res = await fetch(a.url, { headers: authHeaders() });
    if (!res.ok) return toast(`Download failed (${res.status})`);
    const link = h('a', { href: URL.createObjectURL(await res.blob()), download: a.file_name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  };
  const remove = async (a) => {
    await api('DELETE', `/api/attachments/${encodeURIComponent(a.id)}`).catch((e) => toast(e.message));
    load();
  };
  const upload = async (file) => {
    const res = await fetch(`${base}?${new URLSearchParams({ name: file.name })}`, {
      method: 'POST',
      headers: { ...authHeaders(), 'content-type': file.type || 'application/octet-stream' },
      body: file,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast(res.status === 413 ? 'The file is too large' : data.error || `Upload failed (${res.status})`);
    } else toast('File added');
    load();
  };
  const load = async () => {
    const { items } = await api('GET', base);
    const list = items.length
      ? h(
          'ul',
          { class: 'attachments' },
          items.map((a) =>
            h(
              'li',
              {},
              h('button', { class: 'link', onclick: () => download(a) }, a.file_name),
              h('span', { class: 'muted small' }, ` ${fmtBytes(a.size)} · ${fmtRelative(a.created_at)}`),
              canWrite ? h('button', { class: 'link small', title: 'Remove', onclick: () => remove(a) }, ' ✕') : null,
            ),
          ),
        )
      : h('p', { class: 'muted small' }, 'No files yet.');
    const input = canWrite
      ? h('input', {
          type: 'file',
          onchange: (ev) => {
            const file = ev.target.files?.[0];
            if (file) upload(file);
          },
        })
      : null;
    box.replaceChildren(list, ...(input ? [h('label', { class: 'small' }, 'Add a file: ', input)] : []));
  };
  load().catch((e) => box.replaceChildren(errorBox(e)));
  return box;
}

// ---------- generic lists and forms ----------

// ---------- my work and group queues ----------

/** Tables that hold work items (TableDef.task) and that this user can read. */
const taskTables = () => Object.values(state.meta?.tables ?? {}).filter((t) => t.task);

/** "My work", unassigned work and one queue per group of the user, across all tables with work items (GET /api/work). */
async function workView(query) {
  if (!taskTables().length) return noAccess();
  const view = query.get('view') || 'mine';
  const groups = state.me?.subject.groups ?? [];
  let names = {};
  if (groups.length && tableMeta('group')) {
    const params = new URLSearchParams({ filter: JSON.stringify({ id: { $in: groups } }), limit: '200' });
    const res = await api('GET', `/api/t/group?${params}`).catch(() => ({ rows: [] }));
    names = Object.fromEntries(res.rows.map((g) => [g.id, g.name]));
  }
  const tabs = [['mine', 'My work'], ['unassigned', 'Unassigned'], ...groups.map((g) => [`group:${g}`, names[g] || shortId(g)])];
  if (!tabs.some(([key]) => key === view)) tabs.push([view, view.startsWith('group:') ? shortId(view.slice(6)) : view]);
  const data = await api('GET', `/api/work?${new URLSearchParams({ view, ...pageParams(query, 50) })}`);
  const several = taskTables().length > 1;

  const row = (item) => {
    const t = tableMeta(item.table);
    const task = t.task;
    const rec = item.record;
    const sla = Object.values(rec).find((v) => v && typeof v === 'object' && 'status' in v && 'due' in v && v.due === item.due);
    const cell = (field) => (field && field in rec ? display(item.table, rec, field) : '—');
    // A second line of text, such as a case subject: the first search field that is not the display field.
    const title = (t.search ?? []).find((f) => f !== t.display && rec[f]);
    const cells = [
      h('td', {}, h('strong', {}, item.display ?? shortId(item.id)), title ? h('span', { class: 'muted' }, ` ${rec[title]}`) : null),
      several ? h('td', { class: 'muted' }, t.label) : null,
      h('td', {}, task.priority && task.priority in rec ? h('span', { class: `prio prio-${rec[task.priority]}` }, cell(task.priority)) : '—'),
      h('td', {}, cell(task.status)),
      h('td', {}, view === 'mine' ? cell(task.group) : cell(task.assignedTo)),
      h('td', {}, item.due ? h('span', { title: fmtDate(item.due) }, sla ? slaBadge(sla, true) : fmtDate(item.due)) : '—'),
    ];
    return { href: recordLink(item.table, item.id), cells: cells.filter(Boolean) };
  };

  return h(
    'section',
    {},
    h('div', { class: 'page-head' }, h('h1', {}, 'My work', h('span', { class: 'count' }, data.total))),
    h(
      'div',
      { class: 'toolbar' },
      h('div', { class: 'tabs' }, tabs.map(([key, text]) => h('button', { class: key === view ? 'tab active' : 'tab', onclick: () => setQuery('view', key) }, text))),
    ),
    data.items.length
      ? listTable(['Item', ...(several ? ['Type'] : []), 'Priority', 'Status', view === 'mine' ? 'Group' : 'Assigned to', 'Deadline'], data.items.map(row))
      : h('div', { class: 'empty' }, view === 'mine' ? 'Nothing assigned to you.' : 'This queue is empty.'),
    pager({ ...data, rows: data.items }),
  );
}

function pickColumns(t) {
  const cand = t.fields.filter((f) => !f.system && f.type !== 'json' && f.type !== 'text' && t.readable.includes(f.name)).map((f) => f.name);
  const first = t.display ? [t.display] : [];
  return [...first, ...cand.filter((c) => c !== t.display)].slice(0, 6);
}

async function genericList(table, query) {
  const t = tableMeta(table);
  if (!t) return noAccess();
  const q = query.get('q') || '';
  const params = new URLSearchParams(pageParams(query, 200));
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
      t.canCreate ? h('a', { class: 'button primary', href: `#/t/${table}/new` }, 'New') : null,
    ),
    t.search.some((f) => t.queryable.includes(f)) ? h('div', { class: 'toolbar' }, h('div'), searchBox(q)) : null,
    data.rows.length
      ? listTable(
          cols.map((f) => label(table, f)),
          data.rows.map((row) => ({ href: `#/t/${table}/${row.id}`, cells: cols.map((f) => h('td', {}, display(table, row, f))) })),
        )
      : h('div', { class: 'empty' }, 'Nothing found.'),
    pager(data),
  );
}

const refCache = new Map();
const REF_LIST_MAX = 50;

const refName = (t, r) => (t.display ? String(r[t.display] ?? shortId(r.id)) : shortId(r.id));

/**
 * A search field for a reference to a large table (T36): it searches the records the user may read as they type,
 * and, where a module offers it (the CRM connectors), records outside Servry that the user may take over.
 */
function refSearchInput(f, row, filter) {
  let value = row[f.name] ?? null;
  const t = tableMeta(f.ref);
  const listId = `ref-${f.name}-${Math.random().toString(36).slice(2, 8)}`;
  const input = h('input', {
    type: 'search',
    value: value ? row._refs?.[f.name] || shortId(value) : '',
    placeholder: `Search ${(t?.label || f.ref).toLowerCase()}…`,
    autocomplete: 'off',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': listId,
  });
  const list = h('ul', { class: 'ref-results', role: 'listbox', id: listId, hidden: true });
  const show = (items) => {
    list.replaceChildren(...items);
    list.hidden = !items.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
  };
  const choose = (id, name) => {
    value = id;
    input.value = name;
    show([]);
  };
  const option = (name, detail, pick) =>
    h(
      'li',
      {
        role: 'option',
        tabindex: '0',
        onclick: pick,
        onkeydown: (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            pick();
          }
        },
      },
      name,
      detail ? h('small', { class: 'muted' }, ` · ${detail}`) : null,
    );
  let timer;
  let seq = 0;
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' && !list.hidden) {
      ev.preventDefault();
      list.querySelector('li[tabindex]')?.focus();
    }
  });
  input.addEventListener('input', () => {
    value = null;
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return show([]);
    timer = setTimeout(async () => {
      const mine = ++seq;
      const params = new URLSearchParams({ q, limit: '20' });
      if (filter) params.set('filter', JSON.stringify(filter));
      const rows = (await api('GET', `/api/t/${f.ref}?${params}`).catch(() => ({ rows: [] }))).rows;
      if (mine !== seq) return;
      const items = rows.map((r) => option(refName(t, r), null, () => choose(r.id, refName(t, r))));
      const providers = ext.refSearch.get(f.ref) ?? [];
      if (providers.length && t?.canCreate && hasRole('staff')) {
        const more = h('li', { class: 'ref-more' });
        const button = h('button', { type: 'button', class: 'small' }, 'Search outside Servry');
        button.addEventListener('click', async () => {
          button.disabled = true;
          const found = [];
          for (const provider of providers) {
            for (const r of await provider(q).catch((err) => (toast(err.message), []))) {
              found.push(
                option(r.name, r.detail, async () => {
                  try {
                    choose(await r.pick(), r.name);
                  } catch (err) {
                    toast(err.message);
                  }
                }),
              );
            }
          }
          if (mine !== seq) return;
          more.replaceWith(...(found.length ? found : [h('li', { class: 'muted' }, 'Nothing found outside Servry either')]));
        });
        more.append(button);
        items.push(more);
      }
      show(items.length ? items : [h('li', { class: 'muted' }, 'No matches')]);
    }, 250);
  });
  return { el: h('div', { class: 'ref-search' }, input, list), get: () => (input.value.trim() ? value : null) };
}
async function refOptions(table, filter) {
  const key = `${table}:${JSON.stringify(filter || null)}`;
  if (refCache.has(key)) return refCache.get(key);
  const t = tableMeta(table);
  if (!t) return null;
  // Up to REF_LIST_MAX records become a list; a larger table gets a search field (T36).
  const params = new URLSearchParams({ limit: String(REF_LIST_MAX + 1) });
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
  const opts = rows.length > REF_LIST_MAX ? 'search' : rows.map((r) => ({ id: r.id, name: refName(t, r) }));
  refCache.set(key, opts);
  return opts;
}

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Input for one field; returns { el, get }. */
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
    const filter = ext.refFilters.get(`${table}.${f.name}`);
    const opts = await refOptions(f.ref, filter);
    if (opts === 'search') return refSearchInput(f, row, filter);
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
          throw Object.assign(new Error(`'${f.label}' is not valid JSON`), { status: 400 });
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

/**
 * Form: editable fields as inputs, the rest read-only. Sends only changed fields to onSave(changes, base), where base
 * is the record the changes were made on, for saveRecord(table, base, changes).
 */
async function recordForm(table, row, fields, writable, onSave) {
  const inputs = new Map();
  const rows = [];
  const draftKey = (name) => `${table}/${row.id}/${name}`;
  let restored = false;
  let base = row;
  /** The input for a field, starting from the value in base; unsaved long text comes back from the drafts. */
  const addInput = async (name) => {
    const f = fieldMeta(table, name);
    const input = await fieldInput(table, f, base);
    inputs.set(name, input);
    if (f.type === 'text' && row.id) {
      // Unsaved long text comes back, unless someone changed the field in the meantime.
      const saved = base[name] ?? '';
      const draft = drafts.get(draftKey(name));
      if (draft && draft.base === saved) {
        input.el.value = draft.text;
        restored = true;
      } else if (draft) drafts.remove(draftKey(name));
      input.el.addEventListener('input', () => (input.el.value === saved ? drafts.remove(draftKey(name)) : drafts.set(draftKey(name), { base: saved, text: input.el.value })));
    }
    return input.el;
  };
  for (const name of fields) {
    const f = fieldMeta(table, name);
    if (!f) continue;
    const editable = writable.includes(name) && !f.system && !tableMeta(table).computed.some((c) => c.name === name);
    const control = editable ? await addInput(name) : h('div', { class: 'readonly' }, display(table, row, name));
    rows.push(h('label', { class: `field ${f.type === 'text' || f.type === 'json' ? 'wide' : ''}` }, h('span', {}, label(table, name), f.required && editable ? ' *' : ''), control));
  }
  const err = h('div');
  if (!inputs.size) return h('div', { class: 'form' }, rows);

  /** Someone else changed a field that this form changes too: show what they saved and let the user choose. */
  const conflictBox = ({ current, fields: names }) => {
    const again = async (keepTheirs) => {
      // Their values become the starting point, with the old ETag: the next save still checks all other fields.
      const next = { ...base, _refs: { ...base._refs } };
      for (const name of names) {
        next[name] = current[name];
        next._refs[name] = current._refs?.[name];
      }
      if (etags.has(base)) etags.set(next, etags.get(base));
      base = next;
      if (keepTheirs) {
        for (const name of names) {
          const old = inputs.get(name).el;
          drafts.remove(draftKey(name));
          old.replaceWith(await addInput(name));
        }
        if (!Object.keys(changed()).length) return route();
      }
      return submit();
    };
    return h(
      'div',
      { class: 'error', role: 'alert' },
      h('strong', {}, `${current._refs?.updated_by || 'Someone else'} changed this record while you were editing`),
      h('div', {}, 'Your changes are not saved yet. The record now has:'),
      h('ul', {}, names.map((name) => h('li', {}, `${label(table, name)}: `, h('strong', {}, display(table, current, name))))),
      h('div', { class: 'conflict-actions' }, h('button', { type: 'button', onclick: () => again(true) }, 'Keep theirs'), h('button', { type: 'button', onclick: () => again(false) }, 'Replace with mine')),
    );
  };

  const changed = () => {
    const changes = {};
    for (const [name, input] of inputs) {
      const val = input.get();
      const old = base[name] ?? null;
      if (!sameValue(val, old) && !(val === '' && old === null)) changes[name] = val;
    }
    return changes;
  };

  const submit = async () => {
    err.replaceChildren();
    try {
      const changes = changed();
      if (!Object.keys(changes).length && row.id) return toast('No changes');
      // Before onSave, which redraws the page; put back when saving fails.
      const kept = row.id ? Object.keys(changes).map((name) => [draftKey(name), drafts.get(draftKey(name))]) : [];
      for (const [key] of kept) drafts.remove(key);
      try {
        await onSave(changes, base);
      } catch (e) {
        for (const [key, draft] of kept) if (draft) drafts.set(key, draft);
        throw e;
      }
    } catch (e) {
      err.replaceChildren(e.conflict ? conflictBox(e.conflict) : errorBox(e));
    }
  };

  return h(
    'form',
    {
      class: 'form',
      onsubmit: (ev) => {
        ev.preventDefault();
        return submit();
      },
    },
    rows,
    restored
      ? h(
          'p',
          { class: 'muted small', role: 'status' },
          'Your unsaved text is still here. ',
          h('button', { type: 'button', class: 'link', onclick: () => { for (const name of inputs.keys()) drafts.remove(draftKey(name)); route(); } }, 'Discard it'),
        )
      : null,
    err,
    h('div', { class: 'form-actions' }, h('button', { class: 'primary' }, row.id ? 'Save' : 'Create')),
  );
}

async function formView(table, id) {
  const t = tableMeta(table);
  if (!t) return noAccess();
  const isNew = !id;
  if (isNew && !t.canCreate) return noAccess();
  const row = isNew ? { _refs: {}, _access: { write: t.createFields } } : await api('GET', `/api/t/${table}/${encodeURIComponent(id)}`);
  const fill = ext.newDefaults.get(table);
  if (isNew && typeof fill === 'function') fill(row);
  const listHref = listLink(table);
  const stored = t.fields.map((f) => f.name);
  const fields = isNew
    ? stored.filter((f) => t.createFields.includes(f))
    : [...stored.filter((f) => f in row && !fieldMeta(table, f).system), ...t.computed.map((c) => c.name).filter((f) => f in row)];
  const writable = isNew ? t.createFields : row._access.write;
  const form = await recordForm(table, row, fields, writable, async (changes, base) => {
    if (isNew) {
      const created = await api('POST', `/api/t/${table}`, changes);
      toast('Created');
      location.hash = recordLink(table, created.id);
    } else {
      await saveRecord(table, base, changes);
      toast('Saved');
      route();
    }
  });
  const systemFields = isNew ? [] : stored.filter((f) => f in row && fieldMeta(table, f).system && row[f] !== null);
  const title = isNew ? (ext.links.get(table)?.newTitle ?? `${t.label}: new`) : (t.display && row[t.display]) || shortId(row.id);
  return h(
    'section',
    {},
    h('a', { class: 'back', href: listHref }, `← ${navLabel(table)}`),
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
                  h('h2', {}, 'System'),
                  h('dl', { class: 'meta' }, systemFields.map((f) => [h('dt', {}, label(table, f)), h('dd', {}, display(table, row, f))])),
                )
              : null,
            h('div', { class: 'card' }, h('h2', {}, 'Access'), explainPanel(table, id)),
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
  for (const add of ext.actions.get(table) ?? []) {
    if (typeof add === 'function') out.append(...[add(row, run, result)].flat().filter(Boolean));
  }
  if (table === 'user' && hasRole('admin') && row.id !== 'system') {
    out.append(
      run('Issue API token', async () => {
        const r = await api('POST', `/api/users/${row.id}/token`);
        result.replaceChildren(h('div', { class: 'card notice' }, h('strong', {}, 'New token: '), h('code', {}, r.token), h('p', { class: 'small' }, r.note)));
      }),
    );
  }
  if (row._access?.delete) {
    out.append(
      run('Delete', async () => {
        if (!confirm('Delete this record? This cannot be undone.')) return;
        await api('DELETE', `/api/t/${table}/${encodeURIComponent(row.id)}`);
        toast('Deleted');
        location.hash = listLink(table);
      }),
    );
  }
  return h('div', {}, out, result);
}

// ---------- policies ----------

async function policiesView() {
  const list = await api('GET', '/api/access/policies');
  const byTable = new Map();
  for (const p of list) byTable.set(p.table, [...(byTable.get(p.table) || []), p]);
  const tableName = (t) => (t === '*' ? 'All tables' : tableMeta(t)?.label || t);
  return h(
    'section',
    {},
    h('div', { class: 'page-head' }, h('h1', {}, hasRole('admin') ? 'All permission rules' : 'Rules that apply to you', h('span', { class: 'count' }, list.length))),
    h(
      'p',
      { class: 'muted intro' },
      'Permissions are rules stored as data: everything is denied by default, each rule allows something, and a deny rule always wins. ',
      'The same rule filters lists in the database and checks single records, so what you see in a list is exactly what you may open.',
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
              h('span', { class: `badge ${p.effect === 'deny' ? 'red' : 'green'}` }, p.effect === 'deny' ? 'denies' : 'allows'),
              p.actions.map((a) => h('span', { class: 'chip' }, a)),
              h('span', { class: 'muted small' }, p.roles.length ? `roles: ${p.roles.join(', ')}` : 'everyone'),
              p.exceptRoles.length ? h('span', { class: 'muted small' }, `except: ${p.exceptRoles.join(', ')}`) : null,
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


// ---------- the kit for module web parts ----------

/**
 * What a module's web part gets: building blocks of the workspace and ways to add to it. A part never talks to the
 * database or bypasses the API; everything goes through api(), so the access-control model applies as everywhere.
 */
const kit = Object.freeze({
  // Add to the workspace.
  /** A page under #/<segment>/...; the handler gets the remaining segments and the query, and returns a node. */
  page: (segment, handler) => void ext.routes.set(segment, handler),
  /** How a table appears in the menu: order (lower first), href, label (text or function), hidden, staffOnly, when. */
  nav: (table, opts) => void ext.nav.set(table, { ...ext.nav.get(table), ...opts }),
  /** A start page; the one with the highest priority whose table the user can see wins. */
  home: (path, { table = null, priority = 0, when = null } = {}) => void ext.homes.push({ path, table, priority, when }),
  /** Where a table's list and records live, and the title of its "new" form. */
  links: (table, opts) => void ext.links.set(table, { ...ext.links.get(table), ...opts }),
  /** Extra buttons on a record page: (row, run, result) => nodes; run(text, fn) makes a button that shows errors. */
  actions: (table, fn) => void ext.actions.set(table, [...(ext.actions.get(table) ?? []), fn]),
  /** Limit the options of a reference field, for example { kind: 'staff' }. */
  refFilter: (tableField, filter) => void ext.refFilters.set(tableField, filter),
  /**
   * Search outside Servry from a reference field to this table, for example in a CRM: provider(text) returns
   * [{ name, detail, pick }], where pick() takes the record over and resolves to its Servry id. Shown only to users
   * who may create records in the table.
   */
  refSearch: (table, provider) => void ext.refSearch.set(table, [...(ext.refSearch.get(table) ?? []), provider]),
  /** Fill in defaults on a new record before the form shows. */
  newDefaults: (table, fn) => void ext.newDefaults.set(table, fn),
  // Building blocks.
  h,
  api,
  toast,
  errorBox,
  noAccess,
  rerender: () => route(),
  /** Unsaved text of the signed-in user in this tab: get(key), set(key, value), remove(key). */
  drafts,
  setQuery,
  searchBox,
  listTable,
  pageParams,
  pager,
  hasRole,
  /** The signed-in subject ({ id, name, roles, groups }), or null. */
  me: () => state.me?.subject ?? null,
  tableMeta,
  fieldMeta,
  label,
  display,
  shortId,
  fmtDate,
  fmtRelative,
  statusBadge,
  slaBadge,
  slaMeter,
  recordForm,
  saveRecord,
  formView,
  timelineView,
  explainPanel,
  attachmentsPanel,
});

// Core tables: SLA policies, users and groups are for staff; customers only read names from them.
kit.nav('sla_policy', { order: 100, staffOnly: true });
kit.nav('user', { order: 110, staffOnly: true });
kit.nav('group', { order: 120, staffOnly: true });
kit.nav('group_member', { order: 130, staffOnly: true });
kit.refFilter('group.manager', { kind: 'staff' });

boot().catch((e) => document.getElementById('app').replaceChildren(errorBox(e)));
