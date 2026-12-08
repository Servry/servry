// SPDX-License-Identifier: AGPL-3.0-or-later
// Scenario managed-it: the fictional IT service provider Brightline IT, which runs the workplaces of small
// organisations: a service desk, field engineers, two SLA levels and customers with one or more locations.

import type { Scenario, ScenarioRecord } from './index.ts';
import { D, H, caseRecord, noteRecord } from './build.ts';

const holidays = ['2026-12-25', '2026-12-26', '2027-01-01', '2027-04-27', '2027-05-05', '2027-12-25', '2027-12-26'];

export const managedIt: Scenario = {
  name: 'managed-it',
  label: 'Managed IT services',
  description: 'An IT service provider for small organisations: workplaces, backups, networks and onboarding.',
  records: (ctx) => {
    const out: ScenarioRecord[] = [];
    const staff = (key: string, name: string, roles: string[]) =>
      out.push({ table: 'user', data: { id: `msp-${key}`, name, email: `${key}@brightline-it.test`, kind: 'staff', roles } });
    staff('roos', 'Roos Martens', ['case_manager', 'agent']);
    staff('kevin', 'Kevin Dijkman', ['agent']);
    staff('aylin', 'Aylin Yildiz', ['agent']);
    staff('niels', 'Niels Prins', ['agent']);
    out.push(
      { table: 'group', data: { id: 'msp-g-desk', name: 'Brightline Service Desk', description: 'First line: phone, email and remote support', manager: 'msp-roos' } },
      { table: 'group', data: { id: 'msp-g-field', name: 'Brightline Field Engineers', description: 'On-site work and hardware', manager: 'msp-roos' } },
    );
    for (const [group, user] of [['msp-g-desk', 'msp-roos'], ['msp-g-desk', 'msp-kevin'], ['msp-g-desk', 'msp-aylin'], ['msp-g-field', 'msp-niels'], ['msp-g-field', 'msp-roos']]) {
      out.push({ table: 'group_member', data: { id: `${group}--${user}`, group, user } });
    }
    out.push(
      { table: 'sla_policy', data: { id: 'msp-sla-standard', name: 'Brightline Standard', description: 'Business hours', schedule: 'business', holidays,
        targets: { '1': { response: 60, resolution: 480 }, '2': { response: 120, resolution: 960 }, '3': { response: 480, resolution: 2880 }, '4': { response: 960, resolution: 4800 } } } },
      { table: 'sla_policy', data: { id: 'msp-sla-plus', name: 'Brightline Plus', description: 'Extended hours, 07:00 to 21:00', schedule: 'business', business_start: '07:00', business_end: '21:00', holidays,
        targets: { '1': { response: 30, resolution: 240 }, '2': { response: 60, resolution: 480 }, '3': { response: 240, resolution: 1440 }, '4': { response: 480, resolution: 2880 } } } },
    );
    const account = (id: string, name: string, industry: string, extra: Record<string, unknown> = {}) =>
      out.push({ table: 'account', data: { id, name, industry, ...extra } });
    account('msp-a-jdg', 'Jansen & De Groot Accountants', 'Accountancy');
    account('msp-a-zonnehof', 'Zonnehof Dental Practice', 'Healthcare', { notes: 'Patient records: treat as confidential.' });
    account('msp-a-vlinder', 'De Vlinder Childcare', 'Childcare');
    account('msp-a-vlinder-oost', 'De Vlinder Childcare – East', 'Childcare', { parent: 'msp-a-vlinder' });
    account('msp-a-vlinder-west', 'De Vlinder Childcare – West', 'Childcare', { parent: 'msp-a-vlinder' });
    account('msp-a-ploeg', 'Ploeg Architects', 'Architecture');

    const contact = (key: string, name: string, accountId: string, domain: string, portal: boolean, admin = false) => {
      const email = `${key}@${domain}`;
      if (portal) out.push({ table: 'user', data: { id: `msp-u-${key}`, name, email, kind: 'customer' } });
      out.push({
        table: 'contact',
        data: { id: `msp-c-${key}`, name, email, account: accountId, ...(portal ? { user: `msp-u-${key}` } : {}), ...(admin ? { is_account_admin: true } : {}) },
      });
    };
    contact('marieke', 'Marieke de Groot', 'msp-a-jdg', 'jdg-accountants.test', true, true);
    contact('hugo', 'Hugo Jansen', 'msp-a-jdg', 'jdg-accountants.test', true);
    contact('sophie', 'Sophie Lambrechts', 'msp-a-zonnehof', 'zonnehof.test', true, true);
    contact('anouk', 'Anouk Vos', 'msp-a-vlinder', 'devlinder.test', true, true);
    contact('bas', 'Bas Schouten', 'msp-a-vlinder-oost', 'devlinder.test', false);
    contact('iris', 'Iris Ploeg', 'msp-a-ploeg', 'ploeg-architects.test', false);

    const contract = (id: string, name: string, accountId: string, sla: string, extra: Record<string, unknown> = {}) =>
      out.push({ table: 'contract', data: { id, name, account: accountId, sla_policy: sla, start_date: ctx.day(-365), end_date: ctx.day(365), ...extra } });
    contract('msp-k-jdg', 'Managed workplace – Jansen & De Groot', 'msp-a-jdg', 'msp-sla-plus');
    contract('msp-k-zonnehof', 'Managed workplace – Zonnehof', 'msp-a-zonnehof', 'msp-sla-plus');
    contract('msp-k-vlinder', 'Managed workplace – De Vlinder (all locations)', 'msp-a-vlinder', 'msp-sla-standard', { covers_child_accounts: true });
    contract('msp-k-ploeg', 'Managed workplace – Ploeg Architects', 'msp-a-ploeg', 'msp-sla-standard');

    const c = (spec: Parameters<typeof caseRecord>[1]) => out.push(caseRecord(ctx, spec));
    c({
      id: 'msp-case-1', subject: 'Laptop does not start after an update', description: 'The laptop shows a blue screen and restarts in a loop.',
      account: 'msp-a-jdg', contact: 'msp-c-hugo', priority: '2', status: 'in_progress', category: 'incident',
      group: 'msp-g-desk', assignee: 'msp-kevin', by: 'msp-u-hugo', age: 3 * H, response: 20,
    });
    c({
      id: 'msp-case-2', subject: 'Nightly backup failed', description: 'The backup report shows "target not reachable" for the file server.',
      account: 'msp-a-zonnehof', contact: 'msp-c-sophie', priority: '2', status: 'new', channel: 'api', category: 'incident', by: 'msp-roos', age: 6 * H,
    });
    c({
      id: 'msp-case-3', subject: 'New employee starts Monday: account and laptop', description: 'Lisa Kramer, junior accountant. Same access as the other juniors.',
      account: 'msp-a-jdg', contact: 'msp-c-marieke', priority: '3', status: 'in_progress', category: 'request',
      group: 'msp-g-desk', assignee: 'msp-aylin', by: 'msp-u-marieke', age: 2 * D, response: 3 * H,
    });
    c({
      id: 'msp-case-4', subject: 'Printer at the East location is offline',
      account: 'msp-a-vlinder-oost', contact: 'msp-c-bas', priority: '4', status: 'awaiting_customer', channel: 'phone', category: 'incident',
      group: 'msp-g-desk', assignee: 'msp-kevin', by: 'msp-kevin', age: 26 * H, response: 15, paused: 2 * H,
    });
    c({
      id: 'msp-case-5', subject: 'VPN does not connect from home', account: 'msp-a-ploeg', contact: 'msp-c-iris', priority: '3', status: 'resolved',
      channel: 'email', category: 'incident', group: 'msp-g-desk', assignee: 'msp-aylin', by: 'msp-aylin', age: 4 * D, response: 2 * H, resolved: 6 * H,
      resolution: 'Expired client certificate renewed.',
    });
    c({
      id: 'msp-case-6', subject: 'Phishing email reported by reception', description: 'An email asking to "confirm payroll details" with a link. Two colleagues clicked it.',
      account: 'msp-a-zonnehof', contact: 'msp-c-sophie', priority: '1', status: 'in_progress', channel: 'phone', category: 'incident',
      group: 'msp-g-desk', assignee: 'msp-roos', by: 'msp-roos', age: 2 * H, response: 5, confidential: true,
    });
    c({
      id: 'msp-case-7', subject: 'Replace the Wi-Fi access point in the play room',
      account: 'msp-a-vlinder-west', contact: 'msp-c-anouk', priority: '3', status: 'in_progress', category: 'request',
      group: 'msp-g-field', assignee: 'msp-niels', by: 'msp-u-anouk', age: 3 * D, response: 4 * H,
    });
    c({
      id: 'msp-case-8', subject: 'Mailbox is full', account: 'msp-a-jdg', contact: 'msp-c-hugo', priority: '3', status: 'closed', category: 'incident',
      group: 'msp-g-desk', assignee: 'msp-kevin', by: 'msp-u-hugo', age: 15 * D, response: 1 * H, resolved: 3 * H,
      resolution: 'Archive policy enabled; mailbox at 40%.',
    });
    c({
      id: 'msp-case-9', subject: 'Question about renewing the drawing software licences',
      account: 'msp-a-ploeg', contact: 'msp-c-iris', priority: '4', status: 'new', channel: 'email', category: 'question', by: 'msp-roos', age: 30 * H,
    });
    c({
      id: 'msp-case-10', subject: 'Password reset for the shared tablet', account: 'msp-a-vlinder', contact: 'msp-c-anouk', priority: '4', status: 'resolved',
      category: 'request', group: 'msp-g-desk', assignee: 'msp-aylin', by: 'msp-u-anouk', age: 2 * D, response: 30, resolved: 45,
      resolution: 'Password reset; new password given by phone.',
    });
    out.push(
      noteRecord(ctx, 'msp-note-1', 'msp-case-1', 'comment', 'msp-kevin', 2.5 * H, 'Could you bring the laptop to the office tomorrow morning? Meanwhile you can work on the spare laptop at reception.'),
      noteRecord(ctx, 'msp-note-2', 'msp-case-6', 'work_note', 'msp-roos', 100, 'Passwords of both users reset and sessions revoked; blocked the sender domain. Checking sign-in logs for the last 24 hours.'),
      noteRecord(ctx, 'msp-note-3', 'msp-case-4', 'comment', 'msp-kevin', 24 * H, 'Could you check whether the printer display shows an error code, and send a photo?'),
      { table: 'kb_article', data: { id: 'msp-kb-onboarding', title: 'Onboarding checklist for a new employee', category: 'Procedures', audience: 'internal', status: 'published', body: [
        '- Create the account with the access of the role, not of a colleague.',
        '- Prepare the laptop with the standard image and encryption on.',
        '- Register multi-factor authentication together with the employee on day one.',
        '- Add the employee to the right shared mailboxes and folders.',
      ].join('\n') } },
      { table: 'kb_article_case', data: { id: 'msp-kb-link-1', article: 'msp-kb-onboarding', case: 'msp-case-3' } },
    );
    return out;
  },
};
