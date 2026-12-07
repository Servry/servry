# @servry/crm-connectors — CRM connectors

## Problem it solves

Your CRM is the source of truth for customer organisations, contacts and the support level they bought. You don't
want to type them into the service desk again, and the SLA should follow the level in the CRM.

## What is in it

- A `crm_connector` record per CRM, in one of two kinds:
  - **Webhook (push):** the CRM, or an event router such as Knative, Argo Events or Dapr, sends accounts, contacts
    and contracts as plain JSON or as a CloudEvent to `POST /api/connectors/<id>/push`.
  - **JSON/REST (pull):** Servry fetches them from any CRM with a JSON API, page by page, when
    `POST /api/connectors/<id>/sync` is called.
- A field mapping per entity, and a `tier_map` that turns the CRM's support level into a Servry SLA policy, so
  the contract and its deadlines follow the CRM.

No connector is tied to one CRM product: any CRM that speaks JSON over HTTP or CloudEvents works.

## Needs

Core and [Case Management](../case-management/README.md).

## Switch it on

It is on by default. In a selection: `SERVRY_MODULES=case-management,crm-connectors`. In Helm:
`--set 'servry.modules={case-management,crm-connectors}'`.

## Configure

1. As an administrator, create a connector: `POST /api/t/crm_connector` with `name`, `kind` (`push` or
   `json_rest`), `source` (a name for the CRM), `mapping` and `tier_map`. The demo connector `crm-demo` shows a
   complete mapping.
2. **Push:** get a token with `POST /api/connectors/<id>/push-token` (shown once) and configure the CRM or the
   event router to send `Authorization: Bearer <token>`.
3. **Pull:** set `base_url` and, for the CRM's API token, `secret_env` to the name of an environment variable
   that starts with `SERVRY_CRM_`. Supply that variable to the server; in Helm, put it in a Secret and set
   `servry.crmSecretName`. The token itself is never stored in Servry.
4. **Large CRMs:** if the CRM's API can filter on a change time, set `since` in an entity's mapping to the name
   of that query parameter, for example `"since": "updated_after"`. After the first pull, each sync asks only
   for records changed since the previous successful pull (minus five minutes for clock differences), and the
   connector's `pull_cursor` shows up to when changes were fetched. `POST /api/connectors/<id>/sync?full=true`
   fetches everything again. A pull stops after 100 pages per entity; it then says so in `last_result.errors`
   and keeps the cursor, so the next sync continues. A sync never deletes records that the CRM did not return.

5. **Search the CRM from a form (T36):** give an entity's mapping a `search` object, for example
   `"search": { "path": "people/search", "param": "name", "items": "data" }`. A reference field to accounts or
   contacts then offers "Search outside Servry" to staff who may create such records. Picking a result takes it
   over through `POST /api/connectors/<id>/import`. Servry fetches the record from the CRM again for that, so what
   is stored always comes from the CRM, and it is linked by `external_id` like a sync. A contact without an
   account in the CRM becomes a consumer (T35). Customers never search the CRM.

## Check that it works

After a push or a sync, the connector's `last_sync_at` and `last_result` show how many records were created,
updated and skipped, and its timeline records each run. The accounts and contacts carry the CRM's id in
`external_id`.

## API and events

- `POST /api/connectors/<id>/push`, `POST /api/connectors/<id>/sync`, `POST /api/connectors/<id>/push-token`.
- `GET /api/connectors/lookup?table=account|contact&q=<text>` and `POST /api/connectors/<id>/import` with
  `{ table, q, external_id }` (T36).
- Synchronised records emit the usual CloudEvents (`io.servry.account.updated`, ...).

## Switch it off

Leave it out of `SERVRY_MODULES`, or set a connector's `active` to `false` to stop one CRM. The data stays.
