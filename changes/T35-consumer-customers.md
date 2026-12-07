---
type: added
pr: 93
breaking: false
---
Consumers as customers (T35): the account is now optional on contacts, cases and contracts, so a consumer can be a customer without an organisation. A case needs an account, a contact, or both. A consumer sees only their own cases, contact and personal contracts. Their first case in the portal creates their contact from their user record, and a mail inbox set to `new_contacts` turns an unknown sender into a contact. A contract can name a contact instead of an account; a personal contract comes before the account's when the SLA is chosen. Integrations: the `account` field of cases and contacts (and of `io.servry.case.status_changed`) can now be null. Also fixed: by email, a contact without an account could add to another accountless case by naming its number.
