# 07 – Access-control model

Access control is a central part of Servry. This document describes how it works, why it is simpler and safer than the ACL model of ServiceNow, and what remains to be done.

The code is in [`packages/core/src/access/`](../packages/core/src/access/); the policies for customers are in [`packages/customer-data/src/policies.ts`](../packages/customer-data/src/policies.ts) and those for cases in [`packages/case-management/src/policies.ts`](../packages/case-management/src/policies.ts).

## In one paragraph

Permissions are **rules stored as data** (policy as code). Everything is denied by default. Each rule gives a role access to an action on a table, optionally under a condition on the record and with a restriction on fields. Rules add up; one matching deny rule always wins. **One and the same rule** is translated into an SQL filter (for lists) and into a check per record (for opening and changing). A randomly generated test makes sure the two always give the same answer.

## A rule

```ts
{
  id: 'cm.case.customer-admin.read',
  description: 'Customer administrators see all cases of their account(s), including child accounts.',
  table: 'case',
  actions: ['read'],
  roles: ['customer_admin'],
  when: { account: { $in: '$user.admin_account_ids' }, confidential: false },
  fields: { read: ['id', 'number', 'subject', 'status', /* ... */] },
}
```

| Part | Meaning |
|---|---|
| `table`, `actions` | What the rule is about: `read`, `create`, `update`, `delete`. `table: '*'` only without a condition (for example for administrators). |
| `roles` | Who it is for. Empty means every signed-in user. |
| `effect` | `allow` (default) or `deny`. A deny always wins; `exceptRoles` exempts roles. |
| `when` | Condition on the existing record. Operators: `$eq $ne $in $nin $gt $gte $lt $lte $null`, combined with `$and $or $not`. |
| `$user.…` | Refers to the signed-in user: `$user.id`, `$user.groups`, `$user.roles` or a derived attribute. |
| `$can` | Inherits permissions through a reference: `{ case: { $can: 'read' } }` means "you may see the case this note belongs to". Becomes an `EXISTS` subquery; the depth is limited. |
| `check` | Condition the record must meet **after** it is created or changed (like `WITH CHECK` in PostgreSQL). Defaults to `when`, so nobody can move a record outside their own scope. |
| `fields` | `read`, `write` and `exclude`. Without `fields`, all fields. |

## How a decision is made

1. **Role.** Only rules for the user's roles count. Roles come from three sources: stored (`agent`), the kind of user (`staff`, `customer`) and **derived** by modules (`customer_admin` when someone administers a customer account).
2. **Record.** At least one `allow` must match, and no `deny`.
3. **Fields.** The visible fields are the union of the field rules of all rules that allow *this* record. An agent can therefore see more on one case than on another.
4. **Filtering and sorting** is only allowed on fields that are visible in *every* readable record. Otherwise a filter (`assignment_group = X`) could reveal what you may not see.
5. **Writing.** Only writable fields that actually change are checked; then the new record must meet `check`.
6. **Not visible means it does not exist.** A record you may not read returns 404, also when changing it, in the timeline, or as a reference in another record.

System fields (`id`, `created_at`, deadlines set by the SLA engine) can never be written through the API. Secret fields (token hashes) can never be read or written, whatever the policy says.

## Derived attributes: once per request

In ServiceNow, "is this customer in this account or one of its children?" often lives in a script that runs per record. In Servry a module calculates it **once per request** (a *subject enricher*): Case Management sets `contact_ids`, `account_ids` and `admin_account_ids` (with a recursive query through the account hierarchy) on the user. After that, every rule is a simple, indexable `IN` list in SQL.

## Explanation: "Why may I (not) do this?"

`GET /api/access/explain?table=case&id=…&action=read` returns, per rule, whether the role matches and which part of the condition is true or false, with the values. In the web interface this is behind the **Why do I have access?** button. Administrators can request the explanation *for another user* ("why does Fatima not see this confidential case?"). Ordinary users only see their own rules, and values of fields they may not see are masked.

## Comparison with ServiceNow

| | ServiceNow | Servry |
|---|---|---|
| Form | ACL records per table, field and operation, often with a script | Rules as data in the module's code, in git, with review |
| Lists | Records are checked one by one after the query ("rows removed by security constraints"); efficient filtering needs separate before-query rules | The same rule becomes the SQL filter; lists show exactly what you may open, and paging is correct |
| Fields | Separate field ACLs next to table ACLs | Field rules are part of the same rule; union per record |
| Inferring through filters | Needs separate measures | Built in: filtering only on fields that are visible everywhere |
| Inheriting through relations | Script or extra ACLs | `$can` on a reference |
| After a change | Not by default | `check`: the record must still be within your scope afterwards |
| Errors in rules | Only visible in use | Validated at startup: an unknown field or operator is an error |
| Explanation | Debug mode for administrators | Explanation API for everyone (own permissions) and administrators (others) |
| Performance | Scripts per record | One query; fields used in rules get an index automatically |

## What the tests guard

- **SQL and JavaScript give the same answer:** 1,500 random conditions × 7 users over random data with empty values, wrong types, lists and `$can`.
- **A list equals the sum of single checks:** for every user the list contains exactly the records you may open one by one.
- Deny wins, field permissions per record, `check`, 404 for invisible records, validation at load time, masking in the explanation.
- Per module: the Case Management permissions for every role (see [`case.test.ts`](../packages/case-management/test/case.test.ts)).

## Still to do

1. **Policy tests per installation:** an administrator records "Fatima may not see case X" and the test runs on every policy change.
2. **Admin UI for policies** with export to git (rules now live in the module's code).
3. **PostgreSQL row-level security** as a second line of defence, generated from the same policies.
4. **More conditions:** time (only during a shift), origin (IP, device), temporary delegation and "break glass" with an audit trail.
5. **Policy audit:** who changed which rule when, with an explanation of the effect.
6. **External identity:** roles and groups from Keycloak, Entra ID or another OIDC or SCIM source.
