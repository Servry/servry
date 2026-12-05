// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF632 Party Management v5: `organization` on Servry accounts and `individual` on contacts.
// Read, create and update (no delete), always through RecordService with the signed-in user.

import type { Row } from '@servry/core';
import { ValidationError } from '@servry/core';
import {
  READ_ONLY_COMMON,
  has,
  refName,
  resourceRoutes,
  stringIn,
  type FilterSpec,
  type TmfContext,
} from './base.ts';
import { INDIVIDUAL_PATH, ORGANIZATION_PATH, hrefOf } from './paths.ts';

/** Role of the account in an individual's relatedParty. */
export const ROLE_INDIVIDUAL_ACCOUNT = 'account';

/** Account fields that are exposed as a party characteristic (no dedicated TMF632 attribute). */
const ORG_CHARACTERISTICS: Record<string, string> = { industry: 'industry', website: 'website' };

export function organizationRef(id: unknown, name: string | null): Record<string, unknown> {
  const ref: Record<string, unknown> = { id: String(id), href: hrefOf(ORGANIZATION_PATH, id) };
  if (name) ref.name = name;
  ref['@type'] = 'OrganizationRef';
  ref['@referredType'] = 'Organization';
  return ref;
}

/** A PartyRef for TMF621 and TMF629: the account as Organization or the contact as Individual. */
export function partyRef(kind: 'Organization' | 'Individual', id: unknown, name: string | null): Record<string, unknown> {
  const ref: Record<string, unknown> = { id: String(id), href: hrefOf(kind === 'Organization' ? ORGANIZATION_PATH : INDIVIDUAL_PATH, id) };
  if (name) ref.name = name;
  ref['@type'] = 'PartyRef';
  ref['@referredType'] = kind;
  return ref;
}

const stringCharacteristic = (name: string, value: unknown) => ({ name, value: String(value), valueType: 'string', '@type': 'StringCharacteristic' });

function contactMediaOut(row: Row): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (has(row, 'email')) out.push({ contactType: 'email', preferred: true, emailAddress: row.email, '@type': 'EmailContactMedium' });
  if (has(row, 'phone')) out.push({ contactType: 'phone', preferred: !has(row, 'email'), phoneNumber: row.phone, '@type': 'PhoneContactMedium' });
  return out;
}

/**
 * contactMedium in a request. A merge patch replaces the whole array, so a kind that is missing becomes empty.
 * Only the kinds the table stores are accepted.
 */
function contactMediaIn(value: unknown, allowed: ('email' | 'phone')[]): Record<string, unknown> {
  if (!Array.isArray(value)) throw new ValidationError(`'contactMedium' must be an array`);
  const out: Record<string, unknown> = Object.fromEntries(allowed.map((k) => [k, null]));
  const seen = new Set<string>();
  // Servry stores one value per kind: a second entry of the same kind is refused instead of silently dropped.
  const once = (kind: string) => {
    if (seen.has(kind)) throw new ValidationError(`Only one ${kind === 'email' ? 'EmailContactMedium' : 'PhoneContactMedium'} is supported`);
    seen.add(kind);
  };
  for (const item of value) {
    const m = (item ?? {}) as Record<string, unknown>;
    const type = m['@type'];
    if ((type === 'EmailContactMedium' || 'emailAddress' in m) && allowed.includes('email')) {
      once('email');
      out.email = stringIn(m.emailAddress ?? null, 'emailAddress');
    } else if ((type === 'PhoneContactMedium' || 'phoneNumber' in m) && allowed.includes('phone')) {
      once('phone');
      out.phone = stringIn(m.phoneNumber ?? null, 'phoneNumber');
    } else throw new ValidationError(`Supported contact media: ${allowed.map((k) => (k === 'email' ? 'EmailContactMedium' : 'PhoneContactMedium')).join(', ')}`);
  }
  return out;
}

function reject(key: string): never {
  throw new ValidationError(`'${key.slice(0, 64)}' is not supported by this API`);
}

// Organization ↔ account

async function toOrganization(_ctx: TmfContext, row: Row): Promise<Record<string, unknown>> {
  const o: Record<string, unknown> = { id: String(row.id), href: hrefOf(ORGANIZATION_PATH, row.id) };
  if (has(row, 'name')) o.name = row.name;
  if (has(row, 'parent')) {
    o.organizationParentRelationship = {
      relationshipType: 'hierarchical',
      organization: organizationRef(row.parent, refName(row, 'parent')),
      '@type': 'OrganizationParentRelationship',
    };
  }
  const media = contactMediaOut(row);
  if (media.length) o.contactMedium = media;
  const chars = Object.entries(ORG_CHARACTERISTICS)
    .filter(([, field]) => has(row, field))
    .map(([name, field]) => stringCharacteristic(name, row[field]));
  if (chars.length) o.partyCharacteristic = chars;
  if (has(row, 'external_source') && has(row, 'external_id')) {
    o.externalReference = [{ owner: row.external_source, externalIdentifierType: 'account', id: row.external_id, '@type': 'ExternalIdentifier' }];
  }
  o['@type'] = 'Organization';
  return o;
}

function fromOrganization(body: Record<string, unknown>, mode: 'create' | 'update'): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (READ_ONLY_COMMON.includes(key)) continue;
    switch (key) {
      case 'name':
        data.name = stringIn(value, key);
        break;
      case 'organizationParentRelationship': {
        if (value === null) {
          data.parent = null;
          break;
        }
        const org = ((value ?? {}) as Record<string, unknown>).organization as Record<string, unknown> | undefined;
        if (!org || typeof org.id !== 'string') throw new ValidationError(`'organizationParentRelationship' needs an organization with an id`);
        data.parent = org.id;
        break;
      }
      case 'contactMedium':
        Object.assign(data, contactMediaIn(value, ['phone']));
        break;
      case 'partyCharacteristic': {
        if (!Array.isArray(value)) throw new ValidationError(`'partyCharacteristic' must be an array`);
        for (const item of value) {
          const c = (item ?? {}) as Record<string, unknown>;
          const field = typeof c.name === 'string' ? ORG_CHARACTERISTICS[c.name] : undefined;
          if (!field) throw new ValidationError(`Supported party characteristics: ${Object.keys(ORG_CHARACTERISTICS).join(', ')}`);
          data[field] = stringIn(c.value ?? null, `partyCharacteristic.${c.name}`);
        }
        break;
      }
      case 'externalReference': {
        if (!Array.isArray(value) || value.length > 1) throw new ValidationError(`'externalReference' must be an array with at most one entry`);
        const e = (value[0] ?? {}) as Record<string, unknown>;
        data.external_source = value.length ? stringIn(e.owner ?? null, 'externalReference.owner') : null;
        data.external_id = value.length ? stringIn(e.id ?? null, 'externalReference.id') : null;
        break;
      }
      default:
        reject(key);
    }
  }
  // Organization_FVO (TMF632 v5.0.0) requires name.
  if (mode === 'create' && (typeof data.name !== 'string' || !data.name.trim())) {
    throw new ValidationError('Required to create an Organization: name', { fields: ['name'] });
  }
  return data;
}

// Individual ↔ contact

async function toIndividual(_ctx: TmfContext, row: Row): Promise<Record<string, unknown>> {
  const i: Record<string, unknown> = { id: String(row.id), href: hrefOf(INDIVIDUAL_PATH, row.id) };
  // Servry stores one name; it is not split into given and family name, which would be a guess.
  if (has(row, 'name')) {
    i.name = row.name;
    i.formattedName = row.name;
  }
  const media = contactMediaOut(row);
  if (media.length) i.contactMedium = media;
  if (has(row, 'account')) {
    i.relatedParty = [
      {
        role: ROLE_INDIVIDUAL_ACCOUNT,
        partyOrPartyRole: partyRef('Organization', row.account, refName(row, 'account')),
        '@type': 'RelatedPartyOrPartyRole',
      },
    ];
  }
  if (has(row, 'is_account_admin')) {
    i.partyCharacteristic = [{ name: 'isAccountAdmin', value: !!row.is_account_admin, valueType: 'boolean', '@type': 'BooleanCharacteristic' }];
  }
  i['@type'] = 'Individual';
  return i;
}

function fromIndividual(body: Record<string, unknown>, mode: 'create' | 'update'): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  let given: string | null | undefined;
  let prefix: string | null | undefined;
  let family: string | null | undefined;
  for (const [key, value] of Object.entries(body)) {
    if (READ_ONLY_COMMON.includes(key) || key === 'formattedName') continue;
    switch (key) {
      case 'name':
        data.name = stringIn(value, key);
        break;
      case 'givenName':
        given = stringIn(value, key);
        break;
      case 'familyNamePrefix':
        prefix = stringIn(value, key);
        break;
      case 'familyName':
        family = stringIn(value, key);
        break;
      case 'contactMedium':
        Object.assign(data, contactMediaIn(value, ['email', 'phone']));
        break;
      case 'relatedParty': {
        if (!Array.isArray(value)) throw new ValidationError(`'relatedParty' must be an array`);
        for (const item of value) {
          const entry = (item ?? {}) as Record<string, unknown>;
          const ref = (entry.partyOrPartyRole && typeof entry.partyOrPartyRole === 'object' ? entry.partyOrPartyRole : entry) as Record<string, unknown>;
          const role = typeof entry.role === 'string' ? entry.role.toLowerCase() : '';
          if (typeof ref.id !== 'string' || !ref.id) throw new ValidationError('Each related party needs an id');
          if (role === ROLE_INDIVIDUAL_ACCOUNT || (!role && ref['@referredType'] === 'Organization')) data.account = ref.id;
          else throw new ValidationError(`Related party role: '${ROLE_INDIVIDUAL_ACCOUNT}' (the organization of this contact)`);
        }
        break;
      }
      default:
        reject(key);
    }
  }
  if (mode === 'create') {
    // Individual_FVO (TMF632 v5.0.0) requires givenName and familyName.
    const missing = (
      [
        ['givenName', given],
        ['familyName', family],
      ] as const
    )
      .filter(([, v]) => typeof v !== 'string' || !v.trim())
      .map(([k]) => k);
    if (missing.length) throw new ValidationError(`Required to create an Individual: ${missing.join(', ')}`, { fields: missing });
  }
  if (given !== undefined || family !== undefined || prefix !== undefined) {
    if (typeof given !== 'string' || typeof family !== 'string' || !given.trim() || !family.trim()) {
      throw new ValidationError('Give both givenName and familyName to change the name');
    }
    if (data.name === undefined) data.name = [given, prefix, family].filter((v) => typeof v === 'string' && v.trim()).map((v) => v!.trim()).join(' ');
  }
  return data;
}

const nameFilters: Record<string, FilterSpec> = { id: { field: 'id' }, name: { field: 'name' } };

export function partyRoutes() {
  return [
    ...resourceRoutes({
      path: ORGANIZATION_PATH,
      table: 'account',
      filters: { ...nameFilters, 'organizationParentRelationship.organization.id': { field: 'parent' } },
      sortable: { name: 'name', id: 'id' },
      toResource: (ctx, row) => toOrganization(ctx, row),
      fromInput: fromOrganization,
    }),
    ...resourceRoutes({
      path: INDIVIDUAL_PATH,
      table: 'contact',
      filters: { ...nameFilters, 'relatedParty.partyOrPartyRole.id': { field: 'account' }, 'contactMedium.emailAddress': { field: 'email' } },
      sortable: { name: 'name', id: 'id' },
      toResource: (ctx, row) => toIndividual(ctx, row),
      fromInput: fromIndividual,
    }),
  ];
}
