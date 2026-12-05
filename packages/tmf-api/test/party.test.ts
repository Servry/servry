// SPDX-License-Identifier: AGPL-3.0-or-later
// Contract and access tests for TMF632 Party (organization, individual), TMF629 Customer and TMF651 Agreement.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_SUBJECT } from '@servry/core';
import { start } from './helpers/server.ts';

const ORG = '/tmf-api/partyManagement/v5/organization';
const IND = '/tmf-api/partyManagement/v5/individual';
const CUST = '/tmf-api/customer/v5/customer';
const AGR = '/tmf-api/agreementManagement/v4/agreement';
const TT = '/tmf-api/troubleTicket/v5/troubleTicket';

const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();
const merge = 'application/merge-patch+json';

test('Organization: an account with its parent, phone, characteristics and external reference', async (t) => {
  const { call } = await start(t);
  const res = await call(`${ORG}/a-bouw-zwolle`, { user: 'u-sam' });
  assert.equal(res.status, 200);
  const o = res.json;
  assert.equal(o['@type'], 'Organization');
  assert.equal(o.href, `${ORG}/a-bouw-zwolle`);
  assert.equal(o.name, 'Bouwgroep Noord – Zwolle');
  assert.equal(o.organizationParentRelationship.organization.id, 'a-bouw');
  assert.equal(o.organizationParentRelationship.organization.href, `${ORG}/a-bouw`);
  assert.equal(o.organizationParentRelationship.organization.name, 'Bouwgroep Noord');
  assert.deepEqual(
    o.partyCharacteristic.map((c: any) => [c.name, c.value]),
    [['industry', 'Construction']],
  );

  const list = await call(`${ORG}?organizationParentRelationship.organization.id=a-bouw&fields=name`, { user: 'u-sam' });
  assert.deepEqual(ids(list.json), ['a-bouw-zwolle']);
  assert.deepEqual(Object.keys(list.json[0]).sort(), ['@type', 'href', 'id', 'name']);
  assert.equal(list.headers.get('x-total-count'), '1');
});

test('Organization: create and update follow the access policies', async (t) => {
  const { call } = await start(t);
  const body = {
    name: 'Waterschap Delta',
    organizationParentRelationship: { relationshipType: 'hierarchical', organization: { id: 'a-gemeente' } },
    contactMedium: [{ '@type': 'PhoneContactMedium', phoneNumber: '+31 20 000 0000' }],
    partyCharacteristic: [{ name: 'industry', value: 'Government', valueType: 'string' }],
    externalReference: [{ owner: 'example-crm', id: 'ORG-42' }],
    '@type': 'Organization',
  };
  assert.equal((await call(ORG, { user: 'u-fatima', method: 'POST', body })).status, 403, 'agents may not create accounts');
  assert.equal((await call(ORG, { user: 'u-sam', method: 'POST', body: { isLegalEntity: true } })).status, 400, 'name is required');
  const created = await call(ORG, { user: 'u-sam', method: 'POST', body });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('location'), created.json.href);
  assert.equal(created.json.organizationParentRelationship.organization.id, 'a-gemeente');
  assert.equal(created.json.contactMedium[0].phoneNumber, '+31 20 000 0000');
  assert.deepEqual(created.json.externalReference[0], { owner: 'example-crm', externalIdentifierType: 'account', id: 'ORG-42', '@type': 'ExternalIdentifier' });

  const id = created.json.id;
  const renamed = await call(`${ORG}/${id}`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'Waterschap Delta-Zuid', organizationParentRelationship: null } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.json.name, 'Waterschap Delta-Zuid');
  assert.equal(renamed.json.organizationParentRelationship, undefined);
  assert.equal((await call(`${ORG}/${id}`, { user: 'u-fatima', method: 'PATCH', type: merge, body: { name: 'x' } })).status, 403);
  assert.equal((await call(`${ORG}/${id}`, { user: 'u-sam', method: 'PATCH', type: merge, body: { tradingName: 'x' } })).status, 400, 'unsupported attributes are refused');
  assert.equal(
    (await call(`${ORG}/${id}`, { user: 'u-sam', method: 'PATCH', type: merge, body: { contactMedium: [{ '@type': 'EmailContactMedium', emailAddress: 'a@b.test' }] } })).status,
    400,
    'accounts have no email address',
  );
  assert.equal((await call(`${ORG}/${id}`, { user: 'u-sam', method: 'DELETE' })).status, 405, 'no delete in this task');
});

test('Individual: a contact with contact media and its organization', async (t) => {
  const { call } = await start(t);
  const res = await call(`${IND}/c-pieter`, { user: 'u-fatima' });
  assert.equal(res.status, 200);
  const i = res.json;
  assert.equal(i['@type'], 'Individual');
  assert.equal(i.name, 'Pieter Visser');
  assert.equal(i.formattedName, 'Pieter Visser');
  assert.equal(i.givenName, undefined, 'the stored name is not split into given and family name');
  assert.deepEqual(
    i.contactMedium.map((m: any) => [m['@type'], m.emailAddress ?? m.phoneNumber]),
    [['EmailContactMedium', 'pieter@bouwgroep-noord.test']],
  );
  assert.equal(i.relatedParty[0].role, 'account');
  assert.equal(i.relatedParty[0].partyOrPartyRole.href, `${ORG}/a-bouw-zwolle`);

  const byOrg = await call(`${IND}?relatedParty.partyOrPartyRole.id=a-zorg`, { user: 'u-fatima' });
  assert.deepEqual(ids(byOrg.json), ['c-eva']);
  const byMail = await call(`${IND}?contactMedium.emailAddress=linda@bouwgroep-noord.test`, { user: 'u-fatima' });
  assert.deepEqual(ids(byMail.json), ['c-linda']);
});

test('Individual: a customer admin adds a colleague within their own accounts only', async (t) => {
  const { call } = await start(t);
  const body = {
    givenName: 'Sanne',
    familyNamePrefix: 'van',
    familyName: 'Dijk',
    contactMedium: [{ '@type': 'EmailContactMedium', emailAddress: 'sanne@bouwgroep-noord.test' }],
    relatedParty: [{ role: 'account', partyOrPartyRole: { id: 'a-bouw-zwolle', '@referredType': 'Organization' } }],
  };
  assert.equal((await call(IND, { user: 'u-linda', method: 'POST', body: { ...body, givenName: undefined } })).status, 400, 'givenName is required');
  const created = await call(IND, { user: 'u-linda', method: 'POST', body });
  assert.equal(created.status, 201);
  assert.equal(created.json.name, 'Sanne van Dijk');
  const foreign = await call(IND, { user: 'u-linda', method: 'POST', body: { ...body, relatedParty: [{ role: 'account', partyOrPartyRole: { id: 'a-zorg' } }] } });
  assert.ok(foreign.status === 400 || foreign.status === 403, 'not for another customer’s account');
  assert.equal((await call(IND, { user: 'u-pieter', method: 'POST', body })).status, 403, 'a customer without admin rights cannot add contacts');

  const twice = await call(`${IND}/${created.json.id}`, {
    user: 'u-linda',
    method: 'PATCH',
    type: merge,
    body: { contactMedium: [{ '@type': 'EmailContactMedium', emailAddress: 'a@b.test' }, { '@type': 'EmailContactMedium', emailAddress: 'c@d.test' }] },
  });
  assert.equal(twice.status, 400, 'a second email address is refused, not dropped');
  assert.equal((await call(`${IND}/${created.json.id}`, { user: 'u-linda' })).json.contactMedium[0].emailAddress, 'sanne@bouwgroep-noord.test', 'nothing changed');
  const patched = await call(`${IND}/${created.json.id}`, { user: 'u-linda', method: 'PATCH', type: merge, body: { contactMedium: [{ '@type': 'PhoneContactMedium', phoneNumber: '+31 6 0000 0000' }] } });
  assert.equal(patched.status, 200);
  assert.deepEqual(patched.json.contactMedium.map((m: any) => m['@type']), ['PhoneContactMedium'], 'a merge patch replaces the contact media');
});

test('Customers see only their own parties, with the fields they may read', async (t) => {
  const { call } = await start(t);
  assert.deepEqual(ids((await call(ORG, { user: 'u-pieter' })).json), ['a-bouw-zwolle']);
  assert.deepEqual(ids((await call(ORG, { user: 'u-linda' })).json), ['a-bouw', 'a-bouw-zwolle']);
  assert.equal((await call(`${ORG}/a-zorg`, { user: 'u-pieter' })).status, 404);
  const own = await call(`${ORG}/a-bouw`, { user: 'u-linda' });
  assert.equal(own.json.partyCharacteristic.map((c: any) => c.name).join(), 'website', 'industry is not readable for customers');
  assert.deepEqual(ids((await call(IND, { user: 'u-eva' })).json), ['c-eva']);
  assert.equal((await call(`${IND}/c-linda`, { user: 'u-eva' })).status, 404);

  const audit = await call(`${IND}/c-pieter`, { user: 'u-audit' });
  assert.deepEqual(Object.keys(audit.json).sort(), ['@type', 'formattedName', 'href', 'id', 'name'], 'hidden fields are left out');
  assert.equal((await call(`${IND}?contactMedium.emailAddress=x`, { user: 'u-audit' })).status, 403, 'no filtering on hidden fields');
});

test('Customer: accounts in the customer role, read-only, with their agreements', async (t) => {
  const { call } = await start(t);
  const res = await call(`${CUST}/a-zorg`, { user: 'u-sam' });
  assert.equal(res.status, 200);
  assert.equal(res.json['@type'], 'Customer');
  assert.equal(res.json.role, 'customer');
  assert.equal(res.json.engagedParty.href, `${ORG}/a-zorg`);
  assert.equal(res.json.engagedParty['@referredType'], 'Organization');
  assert.deepEqual(res.json.agreement.map((a: any) => [a.id, a.href]), [['k-zorg', `${AGR}/k-zorg`]]);
  assert.equal((await call(CUST, { user: 'u-sam' })).headers.get('x-total-count'), '4');
  assert.deepEqual(ids((await call(CUST, { user: 'u-eva' })).json), ['a-zorg']);
  assert.equal((await call(CUST, { user: 'u-sam', method: 'POST', body: { name: 'x' } })).status, 405, 'read-only');
  const audit = await call(`${CUST}/a-zorg`, { user: 'u-audit' });
  assert.equal(audit.json.agreement, undefined, 'only agreements the user may see');
});

test('Customer: agreement links beyond the first page', async (t) => {
  const { p, call } = await start(t);
  for (let i = 1; i <= 205; i++) {
    await p.records.create(SYSTEM_SUBJECT, 'contract', { id: `k-extra-${String(i).padStart(3, '0')}`, name: `Extra ${i}`, account: 'a-gemeente', sla_policy: 'sla-zilver' });
  }
  const res = await call(`${CUST}/a-gemeente`, { user: 'u-sam' });
  assert.equal(res.json.agreement.length, 205);
  assert.ok(res.json.agreement.some((a: any) => a.id === 'k-extra-205'));
});

test('Agreement: contracts with period, SLA policy and the engaged party, read-only', async (t) => {
  const { call } = await start(t);
  const res = await call(`${AGR}/k-bouw`, { user: 'u-sam' });
  assert.equal(res.status, 200);
  const a = res.json;
  assert.equal(a['@type'], 'Agreement');
  assert.equal(a.name, 'Support contract Bouwgroep Noord');
  assert.equal(a.status, 'active');
  assert.deepEqual(a.agreementPeriod, { startDateTime: '2026-01-01T00:00:00.000Z', endDateTime: '2027-12-31T23:59:59.999Z' });
  assert.deepEqual(a.engagedParty.map((p: any) => [p.id, p.role, p.href]), [['a-bouw', 'customer', `${ORG}/a-bouw`]]);
  assert.equal(a.agreementItem.length, 1, 'agreementItem has at least one entry (minItems 1 in v4)');
  const term = a.agreementItem[0].termOrCondition[0];
  assert.equal(term.id, 'sla-zilver');
  assert.match(term.description, /^Service level: /);
  assert.deepEqual(term.validFor, a.agreementPeriod);
  const audit = await call(`${AGR}/k-bouw`, { user: 'u-audit' });
  assert.deepEqual(audit.json.agreementItem, [{ '@type': 'AgreementItem' }], 'no SLA term for a user who may not see it');
  const chars = Object.fromEntries(a.characteristic.map((c: any) => [c.name, c.value]));
  assert.equal(chars.slaPolicyId, 'sla-zilver');
  assert.equal(typeof chars.slaPolicy, 'string');
  assert.equal(chars.coversChildAccounts, true);

  assert.deepEqual(ids((await call(`${AGR}?engagedParty.id=a-zorg`, { user: 'u-sam' })).json), ['k-zorg']);
  assert.deepEqual(ids((await call(AGR, { user: 'u-pieter' })).json), [], 'contracts of the parent account are not the customer’s own');
  assert.deepEqual(ids((await call(AGR, { user: 'u-linda' })).json), ['k-bouw']);
  assert.equal((await call(`${AGR}/k-zorg`, { user: 'u-linda' })).status, 404);
  assert.equal((await call(`${AGR}/k-bouw`, { user: 'u-sam', method: 'PATCH', type: merge, body: { name: 'x' } })).status, 405, 'read-only');
});

test('TMF621 related parties link to the TMF632 resources', async (t) => {
  const { call } = await start(t);
  const tt = (await call(`${TT}/CS0000001`, { user: 'u-sam' })).json;
  const [account, contact] = tt.relatedParty.map((r: any) => r.partyOrPartyRole);
  assert.equal(account.href, `${ORG}/a-bouw-zwolle`);
  assert.equal(contact.href, `${IND}/c-pieter`);
  assert.equal((await call(account.href, { user: 'u-sam' })).status, 200);
  assert.equal((await call(contact.href, { user: 'u-sam' })).status, 200);
});
