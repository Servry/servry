# Servry web workspace

Plain JavaScript without a framework or build step. Everything it shows comes from the REST API, which enforces the
access-control model; the workspace never decides on its own what someone may see.

## What the workspace itself does

Generic pages for every table the user may open (`#/t/<table>` lists and `#/t/<table>/<id>` forms), the access
explanation on each record, the permission rules (`#/policies`), sign-in with an API token and, in development mode,
the user switcher. For staff, "My work" (`#/work`) shows the open work items of every table that declares them
(`GET /api/work`), with tabs for unassigned work and for each group of the user. It knows nothing about cases,
accounts or connectors.

The top bar shows the menu items that fit on one line and hides the rest instead of scrolling. The **Menu** button,
or Ctrl+K (⌘K on macOS), opens every item this user can see, grouped by the module that owns the table, with a search
field that filters as you type; arrow keys move through the results and Enter opens the first match. The menu only
lists tables that `/api/meta` returns for the user, so it follows the same permissions as the API.

## Module pages

A module brings its own part of the workspace, so you only get the pages of the modules you load
([10 – Modules and packaging](../../docs/10-modules-and-packaging.md)):

1. The module sets `web: { dir }` on its `ServryModule` to a folder with an `index.js`, for example
   `packages/case-management/web/`.
2. The server serves that folder at `/modules/<name>/`, only while the module is loaded and only files inside it.
   `/api/meta` lists `web: "/modules/<name>/index.js"` for the module.
3. After sign-in, the workspace imports the `index.js` of every loaded module and calls its default export with the
   **kit**. A part that fails to load is reported in the browser console and does not stop the others.

```js
// SPDX-License-Identifier: AGPL-3.0-or-later
export default function register(kit) {
  const { h, api, noAccess, tableMeta } = kit;
  kit.nav('work_order', { order: 50, href: '#/work-orders', label: 'Work orders' });
  kit.links('work_order', { list: '#/work-orders', record: (id) => `#/work-orders/${id}` });
  kit.page('work-orders', async (parts, query) => {
    if (!tableMeta('work_order')) return noAccess();
    const data = await api('GET', '/api/t/work_order?limit=50');
    return h('section', {}, h('h1', {}, 'Work orders'), data.rows.map((r) => h('div', {}, r.number)));
  });
}
```

### The kit

| Add to the workspace | |
|---|---|
| `page(segment, (parts, query) => node)` | A page under `#/<segment>/...` |
| `nav(table, { order, href, label, hidden, staffOnly, when })` | How a table appears in the menu; lower `order` first, tables without one last; `label` may be a function; `when()` returning false hides it for this user |
| `home(path, { table, priority, when })` | A start page; the highest priority whose table the user can see (and whose `when()` is true) wins |
| `links(table, { list, record, newTitle })` | Where a table's list and records live; generic links to `#/t/<table>/<id>` are redirected there |
| `actions(table, (row, run, result) => nodes)` | Extra buttons on a record page; `run(text, fn)` makes a button that shows errors in `result` |
| `refFilter('table.field', filter)` | Limits the options of a reference field, for example `{ kind: 'staff' }` |
| `newDefaults(table, (row) => void)` | Fills in defaults on a new record |

| Building blocks | |
|---|---|
| `drafts` | Unsaved text of the signed-in user, kept in this browser tab until it is saved, the tab closes or the user signs out: `get(key)`, `set(key, value)`, `remove(key)`. Remove a draft once it is saved |
| `h`, `api`, `toast`, `errorBox`, `noAccess`, `rerender`, `setQuery`, `searchBox` | DOM, API calls and page helpers (`setQuery` goes back to the first page for any key other than `page`) |
| `listTable(heads, rows)` | A list of records: `heads` are the column headings, `rows` are `{ href, cells }` with one `<td>` per heading. Rows open with the mouse and the keyboard, and become cards on a phone |
| `pageParams(query, size)`, `pager(data)` | Paging for a list: `limit` and `offset` for the REST API from `?page=`, and the range, total and First/Previous/Next controls for its response |
| `hasRole`, `me`, `tableMeta`, `fieldMeta`, `label`, `display`, `shortId` | The signed-in user and the table metadata from `/api/meta` |
| `fmtDate`, `fmtRelative`, `statusBadge`, `slaBadge`, `slaMeter` | Formatting, status and SLA display |
| `recordForm`, `formView`, `timelineView`, `explainPanel` | Forms, the timeline and the access explanation. `recordForm` calls `onSave(changes, base)` |
| `saveRecord(table, base, changes)` | Saves with the ETag of the record as it was read. Changes that someone else made to other fields are kept; when they changed the same field, nothing is saved and `recordForm` lets the user choose. Use it instead of a plain `PATCH` |

Rules for a module part: call only the REST API (through `api`), never rely on hiding something in the page for
security, write user-facing text in English, and start the file with the SPDX header.
