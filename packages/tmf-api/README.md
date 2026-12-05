# @servry/tmf-api

TM Forum Open APIs for Servry ([decision 9](../../docs/06-risicos-en-beslissingen.md): TM Forum at the edge). Each API is a translation of Servry records and goes through `RecordService` with the signed-in user: what someone may not see or change in Servry, they cannot see or change through a TMF API either. Login works as for the REST API (Bearer token; the `x-servry-user` header only in development mode).

## Shared basis (`src/base.ts`)

Every API in this package gets the same behaviour:

- routes under `/tmf-api/<api>/v<version>/...`;
- errors as the TMF `Error` resource: `code`, `reason`, `message`, `status`, `@type: "Error"` (also for 401 and an invalid body);
- `fields=` selection of first-level attributes (`id`, `href` and `@type` are always returned; `fields=none` returns only those);
- paging with `offset` and `limit` (default 50, at most 200), with the headers `X-Total-Count` and `X-Result-Count`;
- attribute filters: `attr=value`, `attr=a,b` (any of) and `attr.gt=`, `.gte=`, `.lt=`, `.lte=` for dates; `sort=attr` or `sort=-attr`;
- `PATCH` with JSON Merge Patch (`application/merge-patch+json`; `application/json` is accepted, JSON Patch is not).

## TMF621 Trouble Ticket v5

Base path: `/tmf-api/troubleTicket/v5/troubleTicket`.

**Specification:** TMF621 Trouble Ticket Management API **v5** (Apache 2.0). Release v5.0.0 (19 September 2023) is listed in the [TM Forum Open API directory](https://www.tmforum.org/oda/open-apis/directory/trouble-ticket-management-api-TMF621/v5.0.0) with its [user guide](https://www.tmforum.org/resources/standard/tmf621-trouble-ticket-management-api-user-guide-v5-0-0). The OpenAPI file this implementation was checked against is the official mirror [`TMF621-Trouble_Ticket-v5.0.1.oas.yaml`](https://github.com/tmforum-apis/TMF621_TroubleTicket/blob/cd24d2357e28501b4ab0def951150639443c0058/TMF621-Trouble_Ticket-v5.0.1.oas.yaml) at commit `cd24d23` (SHA-256 `dd3d242c643d132833c9a883c562bb56401ad3ef9e79c942a1f987e950be5017`), a patch release with the same `/tmf-api/troubleTicket/v5/` base path. The create schema is `TroubleTicket_FVO` (mandatory: `description`, `severity`, `ticketType`). This repository does not include a copy. When it is upgraded, update the version here and in the contract tests.

| Operation | |
|---|---|
| `GET /troubleTicket` | List, with filters, `fields`, paging and sorting |
| `GET /troubleTicket/{id}` | One ticket |
| `POST /troubleTicket` | Create a case (201, with `Location`) |
| `PATCH /troubleTicket/{id}` | Change a case and add notes |
| `DELETE /troubleTicket/{id}` | Delete a case, only where the access policies allow it (by default only case managers) |

### Mapping

| TroubleTicket | Servry `case` |
|---|---|
| `id` | `number` (for example `CS0000001`) |
| `name` | `subject` (on create defaults to the first line of `description`) |
| `description` | `description` |
| `priority` | `priority`: `1` Critical, `2` High, `3` Medium, `4` Low (input also accepts `1`-`4`) |
| `ticketType` | `category` (`question`, `incident`, `request`, `billing`, `complaint`) |
| `status` | `new` acknowledged, `in_progress` inProgress, `awaiting_customer` pending, `resolved`, `closed`, `cancelled`. TMF `rejected` and `held` are refused |
| `channel` | `channel`, as a `ChannelRef` with `id` (`portal`, `email`, `phone`, `chat`, `api`) |
| `creationDate`, `lastUpdate` | `created_at`, `updated_at` |
| `expectedResolutionDate`, `resolutionDate` | `resolution_due` (from the SLA), `resolved_at` |
| `statusChangeHistory`, `statusChangeDate` | status changes from the timeline |
| `statusChangeReason` | when the status becomes `resolved`: the resolution (`resolution_notes`) |
| `note` | `case_note` (only the notes the user may see; customers do not see internal notes) |
| `relatedParty` | role `customer`: the account (`Organization`); role `reporter`: the contact (`Individual`). The Party resources follow in T09 |

Notes:

- A create request needs `description`, `severity` and `ticketType` (non-empty), as in `TroubleTicket_FVO`; a `PATCH` is partial and needs none of them. `severity` is checked but not stored, because Servry has one priority.
- Notes are read in full, also beyond 200 per ticket.
- Read-only attributes (`id`, `href`, dates, `statusChangeHistory`, `@type`) in a request are ignored. Attributes Servry cannot store (for example `attachment`, `requestedResolutionDate`) are refused with 400 instead of being dropped silently.
- Notes cannot be changed or removed. In a `PATCH`, a note whose `id` already exists is left as it is; every other note is added. Notes are added as comments (visible to the customer); internal notes are made through the REST API.
- In a `PATCH` with `relatedParty`, only the parties listed change.
- Changes go through `RecordService`, so they appear on the timeline and are emitted as CloudEvents like every other change. TMF688 notifications and `/hub` follow in T10.
