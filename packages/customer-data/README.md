# @servry/customer-data — Customer data

## Problem it solves

You need one place that says who your customers are and what was agreed with them, whether you handle their questions,
watch over their services or both. Customers see only their own organisation; staff see everyone.

## What is in it

- Accounts with a hierarchy: a parent account and its child accounts.
- Contacts, optionally linked to a user who signs in. A contact without an account is a consumer.
- Contracts for an account, its child accounts if the contract says so, or one contact. A contract names the SLA policy.
- Permissions per role: `agent` reads, `case_manager` manages, customers (user kind `customer`) see their own
  accounts, contacts and contracts, and customer administrators manage the contacts of their organisation.
- The customer context of a signed-in customer (`account_ids`, `contact_ids`, the role `customer_admin`), which other
  modules use in their own permission rules.

## Needs

Core.

## Switch it on

It is on by default, and `case-management` brings it along. To use customer data without cases, name it:

```sh
SERVRY_MODULES=customer-data npm start
```

In Helm: `--set 'servry.modules={customer-data}'`.

## Configure

1. Create an administrator (see the [Core guide](../core/README.md#configure)).
2. Create SLA policies (`/api/t/sla_policy`); every contract names one.
3. Create accounts, contacts and contracts, or let a CRM fill them through
   [CRM connectors](../crm-connectors/README.md).

## Check that it works

Sign in as a contact with a user of kind `customer`: `GET /api/t/account` returns only that customer's own accounts.
`/api/access/explain` says why.

## API and events

- REST: `/api/t/account`, `/api/t/contact`, `/api/t/contract`.
- CloudEvents: `io.servry.account.created`, `.updated` and `.deleted`; the same for `contact` and `contract`.
- TM Forum: the [`tmf-api`](../tmf-api/README.md) module offers them as TMF632, TMF629 and TMF651. It also needs
  Case Management.

The tables were part of Case Management before. Their names, fields, REST paths and events did not change, and the ids
of the permission rules still start with `cm.`.

## Switch it off

Leave it and every module that needs it out of `SERVRY_MODULES`. The tables and data stay in the database; switching it
on again continues where it stopped.
