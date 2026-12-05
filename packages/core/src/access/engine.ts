// SPDX-License-Identifier: AGPL-3.0-or-later
// De toegangsmotor. Uitgangspunten:
//  - standaard weigeren: zonder passende 'allow' geen toegang;
//  - 'allow'-regels tellen bij elkaar op, één passende 'deny' wint altijd;
//  - lijsten worden in de database gefilterd (één SQL-filter, geen nafiltering per rij);
//  - veldrechten zijn de vereniging van de veldregels van alle regels die het record toestaan;
//  - filteren en sorteren mag alleen op velden die in élke leesregel zichtbaar zijn (geen afleiden via filters).

import type { Action, Cond, Policy, PolicyInput } from './policy.ts';
import { condFields, normalizePolicy } from './policy.ts';
import type { CompileEnv, Subject, TraceLine } from './compile.ts';
import { evaluate, toSql, trace } from './compile.ts';
import type { Row, SchemaRegistry } from '../schema.ts';
import type { SqlValue } from '../db.ts';

export const SYSTEM_SUBJECT: Subject = Object.freeze({
  id: 'system',
  name: 'Systeem',
  roles: [],
  groups: [],
  attrs: {},
  system: true,
}) as Subject;

export type RowLoader = (table: string, id: string) => Promise<Row | undefined>;

export interface PolicyExplanation {
  id: string;
  description: string;
  module: string;
  effect: 'allow' | 'deny';
  roles: string[];
  exceptRoles: string[];
  roleMatch: boolean;
  exempt: boolean;
  /** null als de regel niet geëvalueerd is omdat de rol niet past. */
  condition: boolean | null;
  applies: boolean;
  trace: TraceLine[];
  fields?: { read: string[]; write: string[] };
}

export interface Explanation {
  table: string;
  action: Action;
  recordId: string | null;
  subject: { id: string; name?: string; roles: string[]; groups: string[]; attrs: Record<string, unknown> };
  allowed: boolean;
  reason: string;
  policies: PolicyExplanation[];
  fields: string[];
}

export interface TableAccess {
  readable: string[];
  queryable: string[];
  canCreate: boolean;
  createFields: string[];
}

const sameSet = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));

export class AccessEngine {
  readonly policies: Policy[] = [];
  private schema: SchemaRegistry;
  private load: RowLoader;
  private byKey = new Map<string, Policy[]>();

  constructor(schema: SchemaRegistry, load: RowLoader) {
    this.schema = schema;
    this.load = load;
  }

  add(input: PolicyInput, module: string): Policy {
    if (this.policies.some((p) => p.id === input.id)) throw new Error(`Beleid '${input.id}' bestaat al`);
    const policy = normalizePolicy(input, this.schema, module);
    this.policies.push(policy);
    this.byKey.clear();
    return policy;
  }

  /** Alle regels die over deze tabel en actie gaan, ongeacht rol. */
  candidates(table: string, action: Action): Policy[] {
    const key = `${table}:${action}`;
    let list = this.byKey.get(key);
    if (!list) {
      list = this.policies.filter((p) => (p.table === table || p.table === '*') && p.actions.includes(action));
      this.byKey.set(key, list);
    }
    return list;
  }

  roleMatch(p: Policy, s: Subject): boolean {
    return !p.roles.length || p.roles.some((r) => s.roles.includes(r));
  }

  exempt(p: Policy, s: Subject): boolean {
    return p.exceptRoles.some((r) => s.roles.includes(r));
  }

  applicable(s: Subject, table: string, action: Action): { allows: Policy[]; denies: Policy[] } {
    const c = this.candidates(table, action);
    return {
      allows: c.filter((p) => p.effect === 'allow' && this.roleMatch(p, s)),
      denies: c.filter((p) => p.effect === 'deny' && this.roleMatch(p, s) && !this.exempt(p, s)),
    };
  }

  compileEnv(s: Subject, depth = 0, aliases = { n: 0 }): CompileEnv {
    return {
      subject: s,
      schema: this.schema,
      depth,
      aliases,
      refFilter: (t, a, alias, params, d) => this.sqlFilter(s, t, a, alias, params, d, aliases),
      refCan: (t, a, id, d) => this.canId(s, t, a, id, d),
    };
  }

  /** SQL-voorwaarde die precies de records oplevert waarop `s` actie `action` mag uitvoeren. */
  sqlFilter(
    s: Subject,
    table: string,
    action: Action,
    alias: string,
    params: SqlValue[],
    depth = 0,
    aliases = { n: 0 },
  ): string {
    if (s.system) return '1=1';
    const { allows, denies } = this.applicable(s, table, action);
    if (!allows.length) return '1=0';
    const env = this.compileEnv(s, depth, aliases);
    const allow = allows.some((p) => p.when.kind === 'true')
      ? '1=1'
      : `(${allows.map((p) => toSql(p.when, table, alias, env, params)).join(' OR ')})`;
    if (!denies.length) return allow;
    const deny = denies.map((p) => `NOT ${toSql(p.when, table, alias, env, params)}`).join(' AND ');
    return `(${allow} AND ${deny})`;
  }

  private async filter(policies: Policy[], row: Row, table: string, env: CompileEnv, use: 'when' | 'check'): Promise<Policy[]> {
    const out: Policy[] = [];
    for (const p of policies) if (await evaluate(use === 'when' ? p.when : p.check, row, table, env)) out.push(p);
    return out;
  }

  private matching(s: Subject, table: string, action: Action, row: Row, use: 'when' | 'check', depth: number): Promise<Policy[]> {
    return this.filter(this.applicable(s, table, action).allows, row, table, this.compileEnv(s, depth), use);
  }

  private async denied(s: Subject, table: string, action: Action, row: Row, depth: number): Promise<Policy | undefined> {
    const env = this.compileEnv(s, depth);
    for (const p of this.applicable(s, table, action).denies) if (await evaluate(p.when, row, table, env)) return p;
    return undefined;
  }

  /** Mag `s` actie `action` uitvoeren op dit (bestaande) record? */
  async canRow(s: Subject, table: string, action: Action, row: Row, depth = 0): Promise<boolean> {
    if (s.system) return true;
    if (!(await this.matching(s, table, action, row, 'when', depth)).length) return false;
    return !(await this.denied(s, table, action, row, depth));
  }

  async canId(s: Subject, table: string, action: Action, id: string, depth = 0): Promise<boolean> {
    const row = await this.load(table, id);
    return row ? this.canRow(s, table, action, row, depth) : false;
  }

  /** Mag `s` dit nieuwe record aanmaken? Gebruikt `check` van de create-regels. */
  async canCreate(s: Subject, table: string, row: Row): Promise<boolean> {
    if (s.system) return true;
    if (!(await this.matching(s, table, 'create', row, 'check', 0)).length) return false;
    return !(await this.denied(s, table, 'create', row, 0));
  }

  /** Voldoet het record ná een wijziging nog aan een update-regel (`check`)? */
  async canUpdateTo(s: Subject, table: string, next: Row): Promise<boolean> {
    if (s.system) return true;
    return (await this.matching(s, table, 'update', next, 'check', 0)).length > 0;
  }

  private secretFields(table: string): Set<string> {
    return new Set(this.schema.get(table).fields.filter((f) => f.secret).map((f) => f.name));
  }

  policyReadSet(p: Policy, table: string): Set<string> {
    const secret = this.secretFields(table);
    const all = this.schema.allFieldNames(table);
    const base = !p.fields.read || p.fields.read === '*' ? all : p.fields.read;
    const exclude = new Set(p.fields.exclude ?? []);
    const out = new Set(base.filter((f) => !exclude.has(f) && !secret.has(f)));
    out.add('id');
    return out;
  }

  policyWriteSet(p: Policy, table: string): Set<string> {
    const writable = this.schema
      .get(table)
      .fields.filter((f) => !f.system && !f.secret)
      .map((f) => f.name);
    const base = !p.fields.write || p.fields.write === '*' ? writable : p.fields.write.filter((f) => writable.includes(f));
    const exclude = new Set(p.fields.exclude ?? []);
    return new Set(base.filter((f) => !exclude.has(f)));
  }

  private union(sets: Set<string>[]): Set<string> {
    const out = new Set<string>();
    for (const s of sets) for (const f of s) out.add(f);
    return out;
  }

  /** Leesbare velden van een record: vereniging over alle leesregels die dit record toestaan. */
  async readableFields(s: Subject, table: string, row?: Row): Promise<Set<string>> {
    const secret = this.secretFields(table);
    if (s.system) return new Set(this.schema.allFieldNames(table).filter((f) => !secret.has(f)));
    const allows = this.applicable(s, table, 'read').allows;
    const sets = allows.map((p) => this.policyReadSet(p, table));
    if (!sets.length) return new Set();
    // Snelle route: als alle regels dezelfde velden geven, hoeft de rij niet geëvalueerd te worden.
    if (!row || sets.every((x) => sameSet(x, sets[0]))) return this.union(sets);
    const applying = await this.filter(allows, row, table, this.compileEnv(s, 0), 'when');
    return this.union(applying.map((p) => this.policyReadSet(p, table)));
  }

  async writableFields(s: Subject, table: string, action: 'create' | 'update', row: Row): Promise<Set<string>> {
    if (s.system) return new Set(this.schema.get(table).fields.filter((f) => !f.secret).map((f) => f.name));
    const allows = await this.matching(s, table, action, row, action === 'create' ? 'check' : 'when', 0);
    return this.union(allows.map((p) => this.policyWriteSet(p, table)));
  }

  /**
   * Velden waarop gefilterd en gesorteerd mag worden: alleen velden die in élk leesbaar record zichtbaar zijn.
   * Zo kan niemand via een filter de waarde afleiden van een veld dat hij in een deel van de records niet mag zien.
   *  - Is er een leesregel zonder voorwaarde, dan geldt die voor elk record: de velden daarvan zijn veilig.
   *  - Anders: de doorsnede van de velden van alle leesregels.
   */
  queryableFields(s: Subject, table: string): Set<string> {
    const stored = new Set(this.schema.storedFieldNames(table));
    const secret = this.secretFields(table);
    if (s.system) return new Set([...stored].filter((f) => !secret.has(f)));
    const allows = this.applicable(s, table, 'read').allows;
    if (!allows.length) return new Set();
    const unconditional = allows.filter((p) => p.when.kind === 'true');
    let safe: Set<string>;
    if (unconditional.length) {
      safe = this.union(unconditional.map((p) => this.policyReadSet(p, table)));
    } else {
      const sets = allows.map((p) => this.policyReadSet(p, table));
      safe = new Set([...sets[0]].filter((f) => sets.every((x) => x.has(f))));
    }
    return new Set([...safe].filter((f) => stored.has(f)));
  }

  /** Wat kan `s` in het algemeen met deze tabel (voor de gebruikersinterface)? */
  async tableAccess(s: Subject, table: string): Promise<TableAccess | null> {
    const reads = s.system ? [] : this.applicable(s, table, 'read').allows;
    if (!s.system && !reads.length) return null;
    const creates = s.system ? [] : this.applicable(s, table, 'create').allows;
    return {
      readable: [...(await this.readableFields(s, table))],
      queryable: [...this.queryableFields(s, table)],
      canCreate: s.system || creates.length > 0,
      createFields: s.system
        ? this.schema.storedFieldNames(table)
        : [...this.union(creates.map((p) => this.policyWriteSet(p, table)))],
    };
  }

  /** Uitleg per regel: waarom mag (of mag niet) `s` actie `action` op dit record? */
  async explain(
    s: Subject,
    table: string,
    action: Action,
    row: Row,
    opts: { hidden?: Set<string>; onlyOwn?: boolean } = {},
  ): Promise<Explanation> {
    const env = this.compileEnv(s, 0);
    const list = this.candidates(table, action).filter((p) => !opts.onlyOwn || this.roleMatch(p, s));
    const policies: PolicyExplanation[] = [];
    for (const p of list) {
      const roleMatch = this.roleMatch(p, s);
      const exempt = p.effect === 'deny' && this.exempt(p, s);
      const lines: TraceLine[] = [];
      const cond: Cond = action === 'create' && p.effect === 'allow' ? p.check : p.when;
      const condition = roleMatch && !exempt ? await trace(cond, row, table, env, 0, lines, opts.hidden) : null;
      policies.push({
        id: p.id,
        description: p.description,
        module: p.module,
        effect: p.effect,
        roles: p.roles,
        exceptRoles: p.exceptRoles,
        roleMatch,
        exempt,
        condition,
        applies: condition === true,
        trace: lines,
        fields:
          p.effect === 'allow'
            ? { read: [...this.policyReadSet(p, table)], write: [...this.policyWriteSet(p, table)] }
            : undefined,
      });
    }
    const allowing = policies.filter((p) => p.effect === 'allow' && p.applies);
    const denying = policies.filter((p) => p.effect === 'deny' && p.applies);
    const allowed = Boolean(s.system) || (allowing.length > 0 && denying.length === 0);
    let reason: string;
    if (s.system) reason = 'Systeemproces: beleid niet van toepassing';
    else if (denying.length) reason = `Geweigerd door regel '${denying[0].id}'`;
    else if (!allowing.length) reason = 'Geen enkele regel geeft toegang (standaard weigeren)';
    else reason = `Toegestaan door ${allowing.map((p) => `'${p.id}'`).join(', ')}`;
    const fields = !allowed
      ? []
      : action === 'read'
        ? [...(await this.readableFields(s, table, row))]
        : action === 'update' || action === 'create'
          ? [...(await this.writableFields(s, table, action, row))]
          : [];
    return {
      table,
      action,
      recordId: row.id ?? null,
      subject: { id: s.id, name: s.name, roles: s.roles, groups: s.groups, attrs: s.attrs },
      allowed,
      reason,
      policies,
      fields,
    };
  }

  /** Velden die in beleid voorkomen, per tabel: die krijgen automatisch een index. */
  referencedFields(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const p of this.policies) {
      if (p.table === '*') continue;
      const set = out.get(p.table) ?? new Set<string>();
      condFields(p.when, set);
      condFields(p.check, set);
      out.set(p.table, set);
    }
    return out;
  }
}
