# @servry/case-management — Case Management

## Problem it solves

You answer questions and complaints from customers and need to keep promises: response and resolution times per
contract, in business hours. Agents see what they need; customers see only their own cases, and a customer's
administrator sees the cases of their organisation.

## What is in it

- Accounts with a hierarchy, contacts and contracts. A contract sets the SLA policy for its account and,
  if it says so, for child accounts.
- Cases with numbering, priority, category, channel, group and assignee; replies the customer sees and internal
  notes they don't.
- Response and resolution SLAs from the contract; "waiting for customer" pauses the resolution SLA.
- Business rules: a resolution is required to resolve, the assignee must be in the group, closed cases are locked
  except for case managers.
- Permissions per role: `agent`, `case_manager`, customers (user kind `customer`) and customer administrators.
- Prometheus metrics for open cases and SLA breaches.

## Needs

Core.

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

## API and events

- REST: `/api/t/account`, `/api/t/contact`, `/api/t/contract`, `/api/t/case`, `/api/t/case_note`.
- CloudEvents: `io.servry.case.created`, `.updated`, `.deleted` and `io.servry.case.status_changed`; the same for
  the other tables.
- TM Forum: add the [`tmf-api`](../tmf-api/README.md) module.

## Switch it off

Leave it out of `SERVRY_MODULES`. The modules that need it (`crm-connectors`, `tmf-api`) must then be left out
too. The tables and data stay in the database; switching it on again continues where it stopped.
