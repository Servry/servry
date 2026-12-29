# @servry/case-management — Case Management

## Problem it solves

You answer questions and complaints from customers and need to keep promises: response and resolution times per
contract, in business hours. Agents see what they need; customers see only their own cases, and a customer's
administrator sees the cases of their organisation.

## What is in it

- Cases for the accounts and contacts of the [customer-data](../customer-data/README.md) module; the contract there
  sets the SLA policy of the case.
- Consumers as customers: a case belongs to an account, a contact, or both. A consumer sees only their own cases and
  contact. Their first case in the portal creates their contact from their user record, and an inbox set to `new_contacts` turns an
  unknown email sender into a contact.
- Cases with numbering, priority, category, channel, group and assignee; replies the customer sees and internal
  notes they don't.
- Response and resolution SLAs from the contract; "waiting for customer" pauses the resolution SLA.
- Business rules: a resolution is required to resolve, the assignee must be in the group, closed cases are locked
  except for case managers.
- Permissions per role: `agent`, `case_manager`, customers (user kind `customer`) and customer administrators.
- Prometheus metrics for open cases and SLA breaches.
- The requester portal in the web interface: see [below](#the-requester-portal).

## Needs

Core and [Customer data](../customer-data/README.md), which comes along when you select this module.

## Switch it on

It is on by default. In a selection, name it:

```sh
SERVRY_MODULES=case-management npm start
```

In Helm: `--set 'servry.modules={case-management}'`.

## Configure

1. Create an administrator (see the [Core guide](../core/README.md#configure)).
2. Create SLA policies (`/api/t/sla_policy`) with business hours and target times per priority.
3. Create accounts and contracts that point to an SLA policy, or let a CRM fill them through
   [CRM connectors](../crm-connectors/README.md).
4. Create groups and staff users with the role `agent` or `case_manager`, and contacts with a user of kind
   `customer` for the customer portal.

To look around first, start the demo with fictional data: `npm run demo` (see the [quickstart](../../docs/quickstart.md)).

## Check that it works

Create a case as a contact and check that its response and resolution deadlines are filled in. Open the same
case as an agent: the timeline shows every change, and `/api/access/explain` says why someone may or may not see it.

## The requester portal

Users of kind `customer` who are not also staff start on a portal page (`#/portal`) instead of the case list.
It shows, in plain language:

- a search box over the knowledge base, when the [`knowledge`](../knowledge/README.md) module is on (requesters
  find only published articles with audience `public`);
- a button to report a new case (for their own account, or as a consumer without one, at normal priority);
- their open requests, with the ones that wait for their reply marked, and recently closed requests.

From there they open a case to read the conversation and reply. Internal notes, the group, the SLA policy,
confidential cases and the cases of other organisations never reach them: the page only calls the REST API, so
the policies above decide what it shows. A customer administrator also sees the cases of colleagues in their
organisation. The menu for requesters leaves out accounts and contracts; customer administrators keep contacts.

The page uses native links, buttons and form fields, so it works with the keyboard and a screen reader; status
messages have `role="status"` and the search results are announced (`aria-live`). The tests in
`apps/server/test/portal.test.ts` pin down what a requester can and cannot see.

## API and events

- REST: `/api/t/case`, `/api/t/case_note`; accounts, contacts and contracts are in
  [customer-data](../customer-data/README.md#api-and-events).
- CloudEvents: `io.servry.case.created`, `.updated`, `.deleted` and `io.servry.case.status_changed`; the
  first three also for `case_note`.
- TM Forum: add the [`tmf-api`](../tmf-api/README.md) module.

## Switch it off

Leave it out of `SERVRY_MODULES`. The modules that need it (`tmf-api`, `email`, `alerts`, `knowledge`) must then be
left out too; `customer-data` and `crm-connectors` work without it. The tables and data stay in the database; switching it on again continues where it stopped.
