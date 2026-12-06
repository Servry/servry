// SPDX-License-Identifier: AGPL-3.0-or-later
// "Why may I (or this user) do this?" for one record, shared by the REST API and the MCP server.
// Administrators may ask about anyone and see every rule; others only about themselves, and only
// about rules that apply to them and fields they may read.

import type { Subject } from './compile.ts';
import type { Action } from './policy.ts';
import { ACTIONS } from './policy.ts';
import type { Explanation } from './engine.ts';
import type { Platform } from '../platform.ts';
import { ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';

const isAdmin = (s: Subject): boolean => s.roles.includes('admin');

export async function explainRecordAccess(
  platform: Platform,
  s: Subject,
  table: string,
  id: string,
  action: string,
  userId?: string | null,
): Promise<Explanation> {
  if (!ACTIONS.includes(action as Action)) throw new ValidationError(`Unknown action '${action}'`);
  if (!platform.schema.has(table)) throw new NotFoundError(`Unknown table '${table}'`);
  let target = s;
  if (userId && userId !== s.id) {
    if (!isAdmin(s)) throw new ForbiddenError('Only administrators can explain the access of others');
    const t = await platform.subjectFor(userId);
    if (!t) throw new NotFoundError('Unknown or inactive user');
    target = t;
  }
  const row = await platform.records.load(table, id);
  if (!row || (!isAdmin(s) && !(await platform.access.canRow(s, table, 'read', row)))) throw new NotFoundError();
  let hidden: Set<string> | undefined;
  if (!isAdmin(s)) {
    const readable = await platform.access.readableFields(s, table, row);
    hidden = new Set(platform.schema.allFieldNames(table).filter((f) => !readable.has(f)));
  }
  return platform.access.explain(target, table, action as Action, row, { hidden, onlyOwn: !isAdmin(s) });
}
