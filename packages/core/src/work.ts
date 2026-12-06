// SPDX-License-Identifier: AGPL-3.0-or-later
// "My work" and group queues across every table that declares work items (TableDef.task).
// One UNION ALL over those tables, each part filtered by that table's own read permissions (the same SQL filter as
// RecordService.list), so the list never shows a record the user could not open, and no copy of the data is kept.

import type { Subject } from './access/compile.ts';
import type { Platform } from './platform.ts';
import type { Row, SchemaRegistry, TableDef, TaskDef } from './schema.ts';
import type { SqlValue } from './db.ts';
import { NotFoundError, ValidationError } from './errors.ts';

/** Which work: assigned to the user, in one group's queue, or not assigned to anyone yet. */
export type WorkView = { kind: 'mine' } | { kind: 'group'; group: string } | { kind: 'unassigned' };

export interface WorkOptions {
  view: WorkView;
  /** Earliest deadline first (default) or last. Items without a deadline come last either way. */
  order?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
}

/** One work item: the shared fields, and the record as the user may see it. */
export interface WorkItem {
  table: string;
  id: string;
  /** The record's display value, for example the case number. */
  display: string | null;
  assignedTo: string | null;
  group: string | null;
  status: string | null;
  priority: string | null;
  due: string | null;
  record: Row;
}

export interface WorkResult {
  items: WorkItem[];
  total: number;
  offset: number;
  limit: number;
}

const q = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const MAX_LIMIT = 200;

/** Parses the view of GET /api/work: mine, unassigned, or group:<id>. */
export function parseWorkView(raw: string | null): WorkView {
  const v = raw ?? 'mine';
  if (v === 'mine') return { kind: 'mine' };
  if (v === 'unassigned') return { kind: 'unassigned' };
  if (v.startsWith('group:') && v.length > 6) return { kind: 'group', group: v.slice(6) };
  throw new ValidationError("'view' must be mine, unassigned or group:<id>");
}

/** The tables with work items. */
export function taskTables(schema: SchemaRegistry): TableDef[] {
  return schema.all().filter((t) => t.task);
}

/** The work-item fields of each table, to be indexed so the lists stay fast. */
export function taskIndexHints(schema: SchemaRegistry): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const t of taskTables(schema)) {
    const task = t.task!;
    out.set(t.name, new Set([task.assignedTo, task.group, task.status, ...(task.due ? [task.due] : [])]));
  }
  return out;
}

/** The fields one view filters on: the user must be allowed to filter on them, or the table is left out. */
function viewFields(task: TaskDef, view: WorkView): string[] {
  if (view.kind === 'group') return [task.status, task.group];
  return [task.status, task.assignedTo];
}

/**
 * One SELECT per table. A shared field the user may not filter on becomes NULL, so neither the sort order nor the
 * result reveals it; a table whose view fields the user may not filter on is left out entirely.
 */
function part(p: Platform, s: Subject, t: TableDef, view: WorkView, params: SqlValue[], aliases: { n: number }): string | null {
  const task = t.task!;
  const queryable = p.access.queryableFields(s, t.name);
  if (!viewFields(task, view).every((f) => queryable.has(f))) return null;
  const local: SqlValue[] = [];
  const where = [p.access.sqlFilter(s, t.name, 'read', 't0', local, 0, aliases)];
  where.push(`t0.${q(task.status)} IN (${task.open.map(() => '?').join(', ')})`);
  local.push(...task.open);
  if (view.kind === 'mine') {
    where.push(`t0.${q(task.assignedTo)} = ?`);
    local.push(s.id);
  } else if (view.kind === 'unassigned') {
    where.push(`t0.${q(task.assignedTo)} IS NULL`);
  } else {
    where.push(`t0.${q(task.group)} = ?`);
    local.push(view.group);
  }
  const due = task.due && queryable.has(task.due) ? `t0.${q(task.due)}` : 'NULL';
  params.push(...local);
  // The table name is a schema name (the registry only allows [a-z][a-z0-9_]*), so it is safe as a literal; a bound
  // parameter in the select list of a UNION has no type in PostgreSQL.
  return `SELECT '${t.name}' AS "work_table", t0."id" AS "work_id", ${due} AS "work_due" FROM ${q(t.name)} t0 WHERE ${where.join(' AND ')}`;
}

/** Lists work items for the signed-in user, across all task tables, sorted by deadline. */
export async function listWork(p: Platform, s: Subject, opts: WorkOptions): Promise<WorkResult> {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(opts.limit ?? 50)) || 50));
  const offset = Math.max(0, Math.trunc(Number(opts.offset ?? 0)) || 0);
  const params: SqlValue[] = [];
  const aliases = { n: 0 };
  const parts: string[] = [];
  for (const t of taskTables(p.schema)) {
    const sql = part(p, s, t, opts.view, params, aliases);
    if (sql) parts.push(sql);
  }
  if (!parts.length) return { items: [], total: 0, offset, limit };
  const union = parts.join(' UNION ALL ');
  const total = Number((await p.store.get(`SELECT COUNT(*) AS n FROM (${union}) w`, params))!.n);
  const dir = opts.order === 'desc' ? 'DESC' : 'ASC';
  // No deadline last, then the deadline, then a stable order.
  const rows = await p.store.all(
    `SELECT w."work_table", w."work_id" FROM (${union}) w ` +
      `ORDER BY CASE WHEN w."work_due" IS NULL THEN 1 ELSE 0 END, w."work_due" ${dir}, w."work_table", w."work_id" ` +
      `LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const items: WorkItem[] = [];
  for (const r of rows) {
    const table = String(r.work_table);
    const t = p.schema.get(table);
    // Presented as the user may see it (hidden fields removed, references resolved), through RecordService.
    try {
      items.push(toItem(t, await p.records.get(s, table, String(r.work_id))));
    } catch (err) {
      // Deleted or changed out of sight between the two queries.
      if (!(err instanceof NotFoundError)) throw err;
    }
  }
  return { items, total, offset, limit };
}

function toItem(t: TableDef, record: Row): WorkItem {
  const task = t.task!;
  const val = (name: string | undefined): string | null => (name && record[name] !== undefined && record[name] !== null ? String(record[name]) : null);
  return {
    table: t.name,
    id: String(record.id),
    display: val(t.display),
    assignedTo: val(task.assignedTo),
    group: val(task.group),
    status: val(task.status),
    priority: val(task.priority),
    due: val(task.due),
    record,
  };
}
