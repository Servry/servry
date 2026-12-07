# T35 — Consumers as customers: a case without an account

status: review
owner: Claude
release: Servry 1.0 · milestone workspace and channels
depends on: T19

## Goal
Servry works for a customer base of a million consumers as well as for business customers. Today every contact and every case must belong to an account (an organisation), so a consumer has to become an artificial account plus a contact. A consumer should be a customer in their own right.

## Scope
- `case.account` and `contact.account` become optional. A case belongs to an account, a contact, or both; at least one is required.
- Permissions: a customer without an account sees their own cases (as contact or requester) and their own contact record; customers with an account keep today's behaviour. Same rules for REST, TMF and MCP.
- SLA: a case without an account gets its SLA from a contract on the contact, otherwise the default SLA policy. `contract.account` becomes optional and a contract can name a contact instead.
- Contacts on first contact: the portal, incoming email and the API create the contact the first time a consumer gets in touch (matched on email address, then external id), instead of requiring every consumer to be synchronised in advance. Bulk CRM synchronisation stays for business customers.
- TMF: TMF632 Party already exposes every contact as an Individual; TMF621 and TMF683 accept a case for an individual without an organisation.
- Migration: existing data stays valid (every existing case and contact already has an account).

## Acceptance criteria
- A consumer signs in to the portal, creates a case and sees only their own cases, without an account.
- Incoming email from an unknown address creates a contact without an account and a case for it.
- Existing tests for accounts, child accounts and customer administrators still pass; new tests cover the consumer path in SQLite, PostgreSQL and MySQL.
- CloudEvents payloads stay backwards compatible (the account field can now be null; called out in the change file).

## Not in scope
- Searching the CRM from a reference field (T36).
- Households or other groupings of consumers.
- TMF629 Customer for individuals (today TMF629 lists accounts only); a follow-up.
