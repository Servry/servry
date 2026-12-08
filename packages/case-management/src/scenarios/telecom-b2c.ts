// SPDX-License-Identifier: AGPL-3.0-or-later
// Scenario telecom-b2c: consumers of the fictional operator Kestrel Telecom. Consumers are customers without an
// account (T35); most have a personal contract for their subscription, some sign in to the portal themselves.

import type { Scenario, ScenarioRecord } from './index.ts';
import { D, H, caseRecord, noteRecord } from './build.ts';
import { telecomStaff } from './telecom-staff.ts';

/** Fictional consumers: id suffix, name, subscription (null: prepaid, no contract), portal user. */
const consumers: [string, string, 'consumer' | 'consumer-plus' | null, boolean][] = [
  ['noor', 'Noor van Dijk', 'consumer-plus', true],
  ['thijs', 'Thijs de Groot', 'consumer', true],
  ['fenna', 'Fenna Bos', 'consumer', false],
  ['ahmed', 'Ahmed Bennani', 'consumer-plus', false],
  ['sanne', 'Sanne Meijer', 'consumer', true],
  ['ruben', 'Ruben Koster', 'consumer', false],
  ['julia', 'Julia Smits', 'consumer-plus', false],
  ['kees', 'Kees Brouwer', 'consumer', false],
  ['amira', 'Amira Haddou', null, false],
  ['lucas', 'Lucas Peters', 'consumer', false],
  ['eline', 'Eline Dekker', 'consumer', false],
  ['wim', 'Wim van der Linden', null, false],
];

export const telecomB2c: Scenario = {
  name: 'telecom-b2c',
  label: 'Telecom, consumers',
  description: 'A telecom operator with consumers: fibre, mobile and TV subscriptions, without business accounts.',
  records: (ctx) => {
    const out: ScenarioRecord[] = telecomStaff();
    for (const [key, name, plan, portal] of consumers) {
      const email = `${key}@mail.test`;
      if (portal) out.push({ table: 'user', data: { id: `b2c-u-${key}`, name, email, kind: 'customer' } });
      out.push({ table: 'contact', data: { id: `b2c-c-${key}`, name, email, ...(portal ? { user: `b2c-u-${key}` } : {}) } });
    }
    for (const [key, name, plan] of consumers) {
      if (!plan) continue;
      out.push({
        table: 'contract',
        data: {
          id: `b2c-k-${key}`,
          name: `${plan === 'consumer-plus' ? 'Fibre + Mobile Plus' : 'Fibre + Mobile'} – ${name}`,
          contact: `b2c-c-${key}`,
          sla_policy: `tel-sla-${plan}`,
          start_date: ctx.day(-300),
          end_date: ctx.day(400),
        },
      });
    }
    const c = (spec: Parameters<typeof caseRecord>[1]) => out.push(caseRecord(ctx, spec));
    c({
      id: 'b2c-case-1',
      subject: 'No internet since the storm last night',
      description: 'The fibre modem shows a red light. Restarting does not help. I work from home tomorrow.',
      contact: 'b2c-c-noor', priority: '2', status: 'in_progress', channel: 'phone', category: 'incident',
      group: 'tel-g-field', assignee: 'tel-daan', by: 'tel-youssef', age: 5 * H, response: 10,
    });
    c({
      id: 'b2c-case-2',
      subject: 'Wi-Fi is very slow upstairs',
      description: 'Downstairs it is fine, in the bedrooms the speed drops to a few Mbit/s.',
      contact: 'b2c-c-thijs', priority: '4', status: 'awaiting_customer', category: 'question',
      group: 'tel-g-care', assignee: 'tel-lotte', by: 'b2c-u-thijs', age: 2 * D, response: 3 * H, paused: 4 * H,
    });
    c({
      id: 'b2c-case-3',
      subject: 'Unexpected roaming charges on my invoice',
      description: 'I was in Switzerland for a week and was charged €84 for data. I thought my bundle covered Europe.',
      contact: 'b2c-c-sanne', priority: '3', status: 'new', category: 'billing', by: 'b2c-u-sanne', age: 2 * H,
    });
    c({
      id: 'b2c-case-4',
      subject: 'Number porting from my old provider is stuck',
      description: 'The porting was planned for Monday, but my number still works with the old SIM.',
      contact: 'b2c-c-fenna', priority: '2', status: 'in_progress', channel: 'chat', category: 'request',
      group: 'tel-g-care', assignee: 'tel-youssef', by: 'tel-youssef', age: 26 * H, response: 5,
    });
    c({
      id: 'b2c-case-5',
      subject: 'New SIM card after a lost phone',
      contact: 'b2c-c-ahmed', priority: '2', status: 'resolved', channel: 'phone', category: 'request',
      group: 'tel-g-care', assignee: 'tel-lotte', by: 'tel-lotte', age: 3 * D, response: 5, resolved: 2 * H,
      resolution: 'Old SIM blocked, new SIM sent by post and activated on arrival.',
    });
    c({
      id: 'b2c-case-6',
      subject: 'TV channels missing after the software update',
      description: 'Since yesterday the sports channels show "not available in your package".',
      contact: 'b2c-c-ruben', priority: '3', status: 'new', channel: 'email', category: 'incident', by: 'tel-youssef', age: 20 * H,
    });
    c({
      id: 'b2c-case-7',
      subject: 'Technician did not show up for the installation',
      description: 'I took a day off for the appointment between 8 and 12. Nobody came and nobody called.',
      contact: 'b2c-c-julia', priority: '2', status: 'in_progress', channel: 'phone', category: 'complaint',
      group: 'tel-g-field', assignee: 'tel-ingrid', by: 'tel-marloes', age: 28 * H, response: 20,
    });
    c({
      id: 'b2c-case-8',
      subject: 'Moving house: transfer my subscription',
      description: 'I move on the 1st of next month. Can the fibre connection move with me?',
      contact: 'b2c-c-kees', priority: '3', status: 'awaiting_customer', channel: 'email', category: 'request',
      group: 'tel-g-care', assignee: 'tel-youssef', by: 'tel-youssef', age: 4 * D, response: 6 * H, paused: 7 * H,
    });
    c({
      id: 'b2c-case-9',
      subject: 'Cancel my mobile subscription',
      contact: 'b2c-c-lucas', priority: '4', status: 'closed', channel: 'phone', category: 'request',
      group: 'tel-g-care', assignee: 'tel-lotte', by: 'tel-lotte', age: 12 * D, response: 5, resolved: 2 * D,
      resolution: 'Cancelled per the end of the notice period; confirmation sent by email.',
    });
    c({
      id: 'b2c-case-10',
      subject: 'Modem keeps restarting',
      contact: 'b2c-c-eline', priority: '3', status: 'resolved', category: 'incident',
      group: 'tel-g-field', assignee: 'tel-daan', by: 'tel-youssef', age: 6 * D, response: 2 * H, resolved: 2 * D,
      resolution: 'Faulty power adapter; replacement modem delivered.',
    });
    c({
      id: 'b2c-case-11',
      subject: 'Charged twice by direct debit this month',
      contact: 'b2c-c-noor', priority: '2', status: 'new', category: 'billing', by: 'b2c-u-noor', age: 50,
    });
    c({
      id: 'b2c-case-12',
      subject: 'eSIM activation fails on my new phone',
      description: 'Scanning the QR code gives "this code is no longer valid".',
      contact: 'b2c-c-amira', priority: '3', status: 'in_progress', channel: 'chat', category: 'incident',
      group: 'tel-g-care', assignee: 'tel-lotte', by: 'tel-lotte', age: 3 * H, response: 5,
    });
    c({
      id: 'b2c-case-13',
      subject: 'No mobile data in the city centre',
      description: 'Calls work, but mobile data has been gone for an hour. Colleagues with Kestrel have the same.',
      contact: 'b2c-c-wim', priority: '1', status: 'in_progress', channel: 'phone', category: 'incident',
      group: 'tel-g-noc', assignee: 'tel-bram', by: 'tel-youssef', age: 70, response: 10,
    });
    c({
      id: 'b2c-case-14',
      subject: 'How much data is left in my bundle?',
      contact: 'b2c-c-thijs', priority: '4', status: 'resolved', channel: 'chat', category: 'question',
      group: 'tel-g-care', assignee: 'tel-youssef', by: 'b2c-u-thijs', age: 8 * D, response: 3, resolved: 10,
      resolution: 'Explained where to find the usage in the app.',
    });
    out.push(
      noteRecord(ctx, 'b2c-note-1', 'b2c-case-1', 'work_note', 'tel-youssef', 4.5 * H, 'Line test shows no signal on the fibre; storm damage in the street cabinet likely. Sent to Field Service.'),
      noteRecord(ctx, 'b2c-note-2', 'b2c-case-1', 'comment', 'tel-daan', 3 * H, 'A technician visits you tomorrow between 8:00 and 10:00. We will send a text message when the technician is on the way.'),
      noteRecord(ctx, 'b2c-note-3', 'b2c-case-2', 'comment', 'tel-lotte', 2 * D - 3 * H, 'Could you tell us which floor the modem is on and what kind of walls the house has? A Wi-Fi extender may help.'),
      noteRecord(ctx, 'b2c-note-4', 'b2c-case-4', 'work_note', 'tel-youssef', 20 * H, 'Porting request rejected by the donor provider: customer number does not match. Asked the customer for the correct number.'),
      noteRecord(ctx, 'b2c-note-5', 'b2c-case-7', 'work_note', 'tel-ingrid', 24 * H, 'Planning error: the appointment was not assigned to a route. New appointment offered with priority and a goodwill credit.'),
      noteRecord(ctx, 'b2c-note-6', 'b2c-case-13', 'work_note', 'tel-bram', 50, 'Packet core node in the city centre shows errors; vendor support engaged. 300+ similar calls.'),
      { table: 'kb_article', data: { id: 'b2c-kb-modem', title: 'Restarting your fibre modem', category: 'Internet', audience: 'public', status: 'published', body: [
        'Most connection problems are solved by restarting the modem.',
        '',
        '1. Unplug the power adapter of the modem.',
        '2. Wait **30 seconds**, then plug it in again.',
        '3. Wait until the light is steady white (up to five minutes).',
        '',
        'Is the light red? Then there is no signal on the fibre: report a case and mention the colour of the light.',
      ].join('\n') } },
      { table: 'kb_article', data: { id: 'b2c-kb-porting', title: 'Keeping your number when you switch', category: 'Mobile', audience: 'public', status: 'published', body: [
        'You can take your mobile number with you from another provider.',
        '',
        '- Have your **customer number** at the old provider ready.',
        '- Porting takes one to three working days; your old SIM keeps working until then.',
        '- Do not cancel the old subscription yourself: porting does that for you.',
      ].join('\n') } },
      { table: 'kb_article_case', data: { id: 'b2c-kb-link-1', article: 'b2c-kb-porting', case: 'b2c-case-4' } },
    );
    return out;
  },
};
