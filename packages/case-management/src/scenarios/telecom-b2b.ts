// SPDX-License-Identifier: AGPL-3.0-or-later
// Scenario telecom-b2b: business customers of the fictional operator Kestrel Telecom, with sites as child accounts,
// contracts per SLA level, customer administrators who use the portal, and a confidential fraud case.

import type { Scenario, ScenarioRecord } from './index.ts';
import { D, H, caseRecord, noteRecord } from './build.ts';
import { telecomStaff } from './telecom-staff.ts';

export const telecomB2b: Scenario = {
  name: 'telecom-b2b',
  label: 'Telecom, business customers',
  description: 'A telecom operator with business customers: connectivity, business telephony and mobile fleets, with sites and SLAs.',
  records: (ctx) => {
    const out: ScenarioRecord[] = telecomStaff();
    const account = (id: string, name: string, industry: string, extra: Record<string, unknown> = {}) =>
      out.push({ table: 'account', data: { id, name, industry, ...extra } });
    account('b2b-a-havenstad', 'Havenstad Logistics', 'Logistics', { website: 'https://havenstad-logistics.test' });
    account('b2b-a-havenstad-rdam', 'Havenstad Logistics – Rotterdam DC', 'Logistics', { parent: 'b2b-a-havenstad' });
    account('b2b-a-havenstad-venlo', 'Havenstad Logistics – Venlo DC', 'Logistics', { parent: 'b2b-a-havenstad' });
    account('b2b-a-meridiaan', 'Meridiaan Hospital', 'Healthcare', { notes: 'Critical connectivity: redundant fibre routes, 24x7.' });
    account('b2b-a-heuvelzand', 'Municipality of Heuvelzand', 'Government');
    account('b2b-a-vanloon', 'Van Loon Bakery', 'Retail', { notes: 'Twelve employees, three shops; 4G backup for payment terminals.' });
    account('b2b-a-noorderlicht', 'Studio Noorderlicht', 'Creative services');

    const contact = (key: string, name: string, accountId: string, domain: string, portal: boolean, admin = false) => {
      const email = `${key}@${domain}`;
      if (portal) out.push({ table: 'user', data: { id: `b2b-u-${key}`, name, email, kind: 'customer' } });
      out.push({
        table: 'contact',
        data: { id: `b2b-c-${key}`, name, email, account: accountId, ...(portal ? { user: `b2b-u-${key}` } : {}), ...(admin ? { is_account_admin: true } : {}) },
      });
    };
    contact('erik', 'Erik Jansma', 'b2b-a-havenstad', 'havenstad-logistics.test', true, true);
    contact('monique', 'Monique Verbeek', 'b2b-a-havenstad-rdam', 'havenstad-logistics.test', true);
    contact('stefan', 'Stefan Wouters', 'b2b-a-havenstad-venlo', 'havenstad-logistics.test', false);
    contact('hanneke', 'Hanneke Zijlstra', 'b2b-a-meridiaan', 'meridiaan-hospital.test', true, true);
    contact('olaf', 'Olaf Timmer', 'b2b-a-meridiaan', 'meridiaan-hospital.test', false);
    contact('gerda', 'Gerda Hoekstra', 'b2b-a-heuvelzand', 'heuvelzand.test', true, true);
    contact('jeroen', 'Jeroen van Loon', 'b2b-a-vanloon', 'vanloon-bakery.test', false);
    contact('tessa', 'Tessa Mol', 'b2b-a-noorderlicht', 'noorderlicht.test', false);

    const contract = (id: string, name: string, accountId: string, sla: string, extra: Record<string, unknown> = {}) =>
      out.push({ table: 'contract', data: { id, name, account: accountId, sla_policy: sla, start_date: ctx.day(-500), end_date: ctx.day(600), ...extra } });
    contract('b2b-k-havenstad', 'Havenstad Logistics – WAN and mobile fleet', 'b2b-a-havenstad', 'tel-sla-business-critical', { covers_child_accounts: true });
    contract('b2b-k-meridiaan', 'Meridiaan Hospital – critical connectivity', 'b2b-a-meridiaan', 'tel-sla-business-critical');
    contract('b2b-k-heuvelzand', 'Municipality of Heuvelzand – telephony and internet', 'b2b-a-heuvelzand', 'tel-sla-business');
    contract('b2b-k-vanloon', 'Van Loon Bakery – business internet', 'b2b-a-vanloon', 'tel-sla-business');
    // Studio Noorderlicht has no contract: its cases get the installation's default SLA policy, if any.

    const c = (spec: Parameters<typeof caseRecord>[1]) => out.push(caseRecord(ctx, spec));
    c({
      id: 'b2b-case-1',
      subject: 'Leased line Rotterdam DC down',
      description: 'The 1 Gbit/s line to the Rotterdam distribution centre is down; the site runs on 4G backup and scanners are slow.',
      account: 'b2b-a-havenstad-rdam', contact: 'b2b-c-monique', priority: '1', status: 'in_progress', channel: 'phone', category: 'incident',
      group: 'tel-g-noc', assignee: 'tel-bram', by: 'tel-priya', age: 95, response: 8,
    });
    c({
      id: 'b2b-case-2',
      subject: 'SIP trunk: calls drop after 30 seconds',
      description: 'Since this morning incoming calls at the town hall drop after about half a minute.',
      account: 'b2b-a-heuvelzand', contact: 'b2b-c-gerda', priority: '2', status: 'in_progress', category: 'incident',
      group: 'tel-g-business', assignee: 'tel-priya', by: 'b2b-u-gerda', age: 4 * H, response: 25,
    });
    c({
      id: 'b2b-case-3',
      subject: 'Order 25 eSIMs for new drivers',
      description: 'New drivers start on the 1st. Data bundle 20 GB, same profile as the existing fleet.',
      account: 'b2b-a-havenstad', contact: 'b2b-c-erik', priority: '3', status: 'new', category: 'request', by: 'b2b-u-erik', age: 3 * H,
    });
    c({
      id: 'b2b-case-4',
      subject: 'High latency between Venlo and Rotterdam',
      description: 'The warehouse system between the sites responds slowly in the afternoon.',
      account: 'b2b-a-havenstad-venlo', contact: 'b2b-c-stefan', priority: '2', status: 'awaiting_customer', channel: 'email', category: 'incident',
      group: 'tel-g-noc', assignee: 'tel-daan', by: 'tel-priya', age: 2 * D, response: 40, paused: 5 * H,
    });
    c({
      id: 'b2b-case-5',
      subject: 'Invoice lists 48 mobile lines instead of 42',
      account: 'b2b-a-heuvelzand', contact: 'b2b-c-gerda', priority: '3', status: 'new', channel: 'email', category: 'billing', by: 'tel-bram', age: 22 * H,
    });
    c({
      id: 'b2b-case-6',
      subject: 'Plan the yearly failover test of the redundant fibre route',
      account: 'b2b-a-meridiaan', contact: 'b2b-c-hanneke', priority: '3', status: 'in_progress', category: 'request',
      group: 'tel-g-noc', assignee: 'tel-ingrid', by: 'b2b-u-hanneke', age: 5 * D, response: 2 * H,
    });
    c({
      id: 'b2b-case-7',
      subject: 'Weak mobile coverage in the new wing',
      description: 'Staff in the new outpatient wing cannot be reached on their mobile phones on floors 2 and 3.',
      account: 'b2b-a-meridiaan', contact: 'b2b-c-olaf', priority: '2', status: 'new', channel: 'phone', category: 'incident', by: 'tel-priya', age: 40,
    });
    c({
      id: 'b2b-case-8',
      subject: 'Payment terminal in the Market Street shop has no connection',
      account: 'b2b-a-vanloon', contact: 'b2b-c-jeroen', priority: '2', status: 'resolved', channel: 'phone', category: 'incident',
      group: 'tel-g-business', assignee: 'tel-bram', by: 'tel-bram', age: 3 * D, response: 10, resolved: 3 * H,
      resolution: 'The 4G backup SIM was not activated after the router swap. Activated; terminal tested with the customer.',
    });
    c({
      id: 'b2b-case-9',
      subject: 'Add 50 extensions to the number range',
      account: 'b2b-a-heuvelzand', contact: 'b2b-c-gerda', priority: '4', status: 'resolved', category: 'request',
      group: 'tel-g-business', assignee: 'tel-priya', by: 'b2b-u-gerda', age: 9 * D, response: 4 * H, resolved: 3 * D,
      resolution: 'Extensions 3100–3149 added and routed to the new call group.',
    });
    c({
      id: 'b2b-case-10',
      subject: 'Delivery time of the new fibre connection for the library',
      description: 'We were promised eight weeks; it is now fourteen weeks and there is still no date.',
      account: 'b2b-a-heuvelzand', contact: 'b2b-c-gerda', priority: '3', status: 'in_progress', channel: 'email', category: 'complaint',
      group: 'tel-g-business', assignee: 'tel-priya', by: 'tel-priya', age: 6 * D, response: 3 * H,
    });
    c({
      id: 'b2b-case-11',
      subject: 'Upgrade our internet to 1 Gbit/s',
      account: 'b2b-a-noorderlicht', contact: 'b2b-c-tessa', priority: '4', status: 'closed', channel: 'email', category: 'request',
      group: 'tel-g-business', assignee: 'tel-bram', by: 'tel-bram', age: 20 * D, response: 2 * H, resolved: 6 * D,
      resolution: 'Upgraded; new router installed.',
    });
    c({
      id: 'b2b-case-12',
      subject: 'Suspected SIM fraud on a company line',
      description: 'One line shows hundreds of calls to premium numbers abroad during the night.',
      account: 'b2b-a-havenstad', contact: 'b2b-c-erik', priority: '2', status: 'in_progress', channel: 'phone', category: 'incident',
      group: 'tel-g-business', assignee: 'tel-ingrid', by: 'tel-ingrid', age: 7 * H, response: 15, confidential: true,
    });
    out.push(
      noteRecord(ctx, 'b2b-note-1', 'b2b-case-1', 'work_note', 'tel-bram', 80, 'Loss of light on the access fibre. Civil works near the A15 reported a cable strike; repair crew dispatched.'),
      noteRecord(ctx, 'b2b-note-2', 'b2b-case-1', 'comment', 'tel-bram', 60, 'We have found the cause: a fibre cable was damaged during road works. A repair crew is on site; we expect the line back within three hours.'),
      noteRecord(ctx, 'b2b-note-3', 'b2b-case-2', 'work_note', 'tel-priya', 3 * H, 'Session timers expire: the customer PBX does not answer re-INVITEs since its firmware update.'),
      noteRecord(ctx, 'b2b-note-4', 'b2b-case-4', 'comment', 'tel-daan', 2 * D - 5 * H, 'Our measurements show no packet loss on the WAN. Could you send a traceroute from a warehouse PC during the slow period?'),
      noteRecord(ctx, 'b2b-note-5', 'b2b-case-12', 'work_note', 'tel-ingrid', 6 * H, 'International calls blocked on the line; SIM replaced. Only fraud team and the account administrator are informed.'),
      { table: 'kb_article', data: { id: 'b2b-kb-outage', title: 'Escalation for a leased line outage', category: 'Procedures', audience: 'internal', status: 'published', body: [
        '## When',
        '',
        'A business customer with a critical connectivity contract reports a line down, or the NOC sees loss of light.',
        '',
        '## Steps',
        '',
        '- Register the case with priority **1 - Critical** in the group *Kestrel Network Operations*.',
        '- Check whether the site switched to its backup and tell the customer.',
        '- Post a customer update at least every hour until the line is back.',
      ].join('\n') } },
      { table: 'kb_article_case', data: { id: 'b2b-kb-link-1', article: 'b2b-kb-outage', case: 'b2b-case-1' } },
    );
    return out;
  },
};
