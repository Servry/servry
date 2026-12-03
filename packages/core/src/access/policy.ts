// SPDX-License-Identifier: AGPL-3.0-or-later
// Toegangsbeleid als data: declaratief, te valideren, te testen en in git te beheren.

import type { SchemaRegistry } from '../schema.ts';
import { ValidationError } from '../errors.ts';

export type Action = 'read' | 'create' | 'update' | 'delete';
export const ACTIONS: Action[] = ['read', 'create', 'update', 'delete'];

export type Scalar = string | number | boolean | null;
/** Verwijzing naar een eigenschap van de ingelogde gebruiker, geschreven als "$user.groups". */
export interface UserRef {
  $user: string;
}
export type Operand = Scalar | Scalar[] | UserRef;
export type CmpOp = 'eq' | 'ne' | 'in' | 'nin' | 'gt' | 'gte' | 'lt' | 'lte' | 'null';

/** Genormaliseerde voorwaarde (AST). Wordt zowel naar SQL als naar een JS-predicaat vertaald. */
export type Cond =
  | { kind: 'true' }
  | { kind: 'false' }
  | { kind: 'and'; items: Cond[] }
  | { kind: 'or'; items: Cond[] }
  | { kind: 'not'; item: Cond }
  | { kind: 'cmp'; field: string; op: CmpOp; value: Operand }
  /** Referentieveld: de gebruiker mag `action` uitvoeren op het record waarnaar verwezen wordt (rechten erven). */
  | { kind: 'can'; field: string; action: Action };

/** Invoersyntax in Mongo-stijl, bijvoorbeeld { account: { $in: "$user.account_ids" }, confidential: false }. */
export type ConditionInput = { [key: string]: unknown };

export interface FieldRules {
  /** Leesbare velden; standaard alle velden. */
  read?: string[] | '*';
  /** Schrijfbare velden; standaard alle niet-systeemvelden. */
  write?: string[] | '*';
  /** Velden die altijd uitgesloten zijn (lezen én schrijven). */
  exclude?: string[];
}

export interface PolicyInput {
  id: string;
  description?: string;
  /** Tabelnaam, of '*' voor alle tabellen (alleen zonder voorwaarde). */
  table: string;
  actions: Action[];
  /** Standaard 'allow'. Een 'deny' wint altijd van een 'allow'. */
  effect?: 'allow' | 'deny';
  /** De gebruiker moet minstens één van deze rollen hebben. Leeg of weggelaten = elke ingelogde gebruiker. */
  roles?: string[];
  /** Alleen bij 'deny': gebruikers met één van deze rollen vallen er niet onder. */
  exceptRoles?: string[];
  /** Voorwaarde op het bestaande record (rij-niveau). */
  when?: ConditionInput;
  /**
   * Voorwaarde waaraan een nieuw of gewijzigd record moet voldoen (create/update), zoals WITH CHECK in PostgreSQL.
   * Standaard gelijk aan `when`, zodat niemand een record buiten zijn eigen bereik kan schuiven.
   * `check: {}` betekent: geen extra eis na de wijziging.
   */
  check?: ConditionInput;
  /** Veldniveau-regels (alleen bij 'allow'). */
  fields?: FieldRules;
}

export interface Policy {
  id: string;
  description: string;
  module: string;
  table: string;
  actions: Action[];
  effect: 'allow' | 'deny';
  roles: string[];
  exceptRoles: string[];
  when: Cond;
  check: Cond;
  whenInput?: ConditionInput;
  checkInput?: ConditionInput;
  fields: FieldRules;
}

const OPS: Record<string, CmpOp | 'can'> = {
  $eq: 'eq',
  $ne: 'ne',
  $in: 'in',
  $nin: 'nin',
  $gt: 'gt',
  $gte: 'gte',
  $lt: 'lt',
  $lte: 'lte',
  $null: 'null',
  $can: 'can',
};

export function isUserRef(v: unknown): v is UserRef {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && '$user' in v;
}

function isScalar(v: unknown): v is Scalar {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

function parseOperand(v: unknown, where: string): Operand {
  if (typeof v === 'string' && v.startsWith('$user.')) {
    const path = v.slice(6);
    if (!/^[a-z][a-z0-9_]*$/.test(path)) throw new ValidationError(`Ongeldige gebruikersverwijzing '${v}' bij '${where}'`);
    return { $user: path };
  }
  if (isScalar(v)) return v;
  if (Array.isArray(v) && v.every(isScalar)) return v;
  throw new ValidationError(`Ongeldige waarde in voorwaarde bij '${where}'`);
}

/**
 * Valideert en normaliseert een voorwaarde. Onbekende velden of operatoren geven direct een fout:
 * fouten in beleid worden bij het opstarten gevonden, niet pas in productie.
 */
export function parseCondition(input: unknown, table: string, schema: SchemaRegistry): Cond {
  if (input === undefined || input === null) return { kind: 'true' };
  if (typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('Een voorwaarde moet een object zijn');
  const items: Cond[] = [];
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(val)) throw new ValidationError(`'${key}' verwacht een lijst met voorwaarden`);
      items.push({ kind: key === '$and' ? 'and' : 'or', items: val.map((v) => parseCondition(v, table, schema)) });
      continue;
    }
    if (key === '$not') {
      items.push({ kind: 'not', item: parseCondition(val, table, schema) });
      continue;
    }
    const field = schema.storedField(table, key);
    if (!field) throw new ValidationError(`Onbekend veld '${key}' in voorwaarde op tabel '${table}'`);
    if (field.type === 'json' || field.secret) throw new ValidationError(`Op veld '${key}' kan niet worden gefilterd`);
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      const entries = Object.entries(val as Record<string, unknown>);
      if (!entries.length) throw new ValidationError(`Lege operator bij '${key}'`);
      for (const [opKey, opVal] of entries) {
        const op = OPS[opKey];
        if (!op) throw new ValidationError(`Onbekende operator '${opKey}' bij '${key}'`);
        if (op === 'can') {
          if (field.type !== 'reference') throw new ValidationError(`$can kan alleen op referentievelden ('${key}')`);
          if (!ACTIONS.includes(opVal as Action)) throw new ValidationError(`$can verwacht een actie (read/create/update/delete)`);
          items.push({ kind: 'can', field: key, action: opVal as Action });
        } else if (op === 'null') {
          items.push({ kind: 'cmp', field: key, op: 'null', value: Boolean(opVal) });
        } else {
          items.push({ kind: 'cmp', field: key, op, value: parseOperand(opVal, key) });
        }
      }
    } else {
      const operand = parseOperand(val, key);
      items.push({ kind: 'cmp', field: key, op: Array.isArray(operand) ? 'in' : 'eq', value: operand });
    }
  }
  if (!items.length) return { kind: 'true' };
  return items.length === 1 ? items[0] : { kind: 'and', items };
}

/** Alle velden die in een voorwaarde voorkomen (voor indexen en voor controle van filters). */
export function condFields(c: Cond, out = new Set<string>()): Set<string> {
  switch (c.kind) {
    case 'and':
    case 'or':
      c.items.forEach((i) => condFields(i, out));
      break;
    case 'not':
      condFields(c.item, out);
      break;
    case 'cmp':
    case 'can':
      out.add(c.field);
      break;
  }
  return out;
}

export function normalizePolicy(input: PolicyInput, schema: SchemaRegistry, module: string): Policy {
  const where = `beleid '${input.id}'`;
  if (!input.id || !/^[a-z0-9][a-z0-9._-]*$/.test(input.id)) throw new Error(`Ongeldige id voor ${where}`);
  if (!input.actions?.length || !input.actions.every((a) => ACTIONS.includes(a))) {
    throw new Error(`${where}: 'actions' moet een of meer van ${ACTIONS.join(', ')} bevatten`);
  }
  const effect = input.effect ?? 'allow';
  if (effect !== 'allow' && effect !== 'deny') throw new Error(`${where}: ongeldig effect '${effect}'`);
  if (input.table !== '*' && !schema.has(input.table)) throw new Error(`${where}: onbekende tabel '${input.table}'`);
  if (input.table === '*' && input.when) throw new Error(`${where}: beleid voor alle tabellen kan geen voorwaarde hebben`);
  if (effect === 'deny' && input.fields) throw new Error(`${where}: een 'deny' werkt op recordniveau en kan geen veldregels hebben`);
  if (effect === 'allow' && input.exceptRoles?.length) throw new Error(`${where}: 'exceptRoles' kan alleen bij 'deny'`);
  if (input.check && (effect === 'deny' || input.table === '*')) throw new Error(`${where}: 'check' kan alleen bij 'allow' op één tabel`);
  if (input.check && !input.actions.some((a) => a === 'create' || a === 'update')) {
    throw new Error(`${where}: 'check' heeft alleen zin bij create of update`);
  }

  let when: Cond = { kind: 'true' };
  let check: Cond = when;
  try {
    if (input.table !== '*') {
      when = parseCondition(input.when, input.table, schema);
      check = input.check === undefined ? when : parseCondition(input.check, input.table, schema);
    }
  } catch (e) {
    throw new Error(`${where}: ${(e as Error).message}`);
  }

  const fields = input.fields ?? {};
  if (input.table !== '*') {
    const known = new Set(schema.allFieldNames(input.table));
    for (const list of [fields.read, fields.write, fields.exclude]) {
      if (Array.isArray(list)) {
        for (const f of list) if (!known.has(f)) throw new Error(`${where}: onbekend veld '${f}' in veldregels`);
      }
    }
  }

  return {
    id: input.id,
    description: input.description ?? '',
    module,
    table: input.table,
    actions: [...input.actions],
    effect,
    roles: input.roles ?? [],
    exceptRoles: input.exceptRoles ?? [],
    when,
    check,
    whenInput: input.when,
    checkInput: input.check,
    fields,
  };
}
