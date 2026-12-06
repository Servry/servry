# @servry/tmf-api

TM Forum Open APIs for Servry ([decision 9](../../docs/06-risks-and-decisions.md): TM Forum at the edge). Each API is a translation of Servry records and goes through `RecordService` with the signed-in user: what someone may not see or change in Servry, they cannot see or change through a TMF API either. Login works as for the REST API (Bearer token; the `x-servry-user` header only in development mode).

## Problem it solves

Telecom and OSS/BSS systems already speak TM Forum Open APIs. With this module they open, follow and subscribe to
tickets, and read customer organisations, contacts and agreements, the roles and permissions of users, the messages
and interactions with customers, and SLAs and their violations, without a Servry-specific integration.

## Needs

Core and [Case Management](../case-management/README.md).

## Switch it on

It is on by default. In a selection: `SERVRY_MODULES=case-management,tmf-api`. In Helm:
`--set 'servry.modules={case-management,tmf-api}'`. The module brings its own background service, the `/hub`
dispatcher (`tmf-hub` in the start-up log), which delivers TMF621 notifications to subscribers.

## Configure

- Give the calling system a user with an API token and the roles it needs; the TMF APIs apply the same
  permissions as the REST API.
- `/hub` callbacks must use `https` and a public address. `SERVRY_TMF_HUB_ALLOW_PRIVATE=1` allows private
  addresses, for example inside one cluster; in development mode, `http` to a loopback address is allowed too. See [`/hub`](#tmf621-notifications-hub).
- On the ODA Canvas, see [Installing on the ODA Canvas](../../docs/oda-canvas.md). The ODA Component exposes these APIs, so the chart refuses `oda.enabled` with a module selection that leaves out `tmf-api`.

## Check that it works

```sh
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4310/tmf-api/troubleTicket/v5/troubleTicket?limit=1
```

A `200` with a list (possibly empty) means the module is on; `404` means it is not loaded.

## Switch it off

Leave it out of `SERVRY_MODULES`. The TMF routes and the `/hub` dispatcher are then gone; subscriptions and
pending deliveries stay in the database and continue when the module is switched on again.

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
| `relatedParty` | role `customer`: the account (`Organization`); role `reporter`: the contact (`Individual`). The `href` links to the TMF632 organization or individual |

Notes:

- A create request needs `description`, `severity` and `ticketType` (non-empty), as in `TroubleTicket_FVO`; a `PATCH` is partial and needs none of them. `severity` is checked but not stored, because Servry has one priority.
- Notes are read in full, also beyond 200 per ticket.
- Read-only attributes (`id`, `href`, dates, `statusChangeHistory`, `@type`) in a request are ignored. Attributes Servry cannot store (for example `attachment`, `requestedResolutionDate`) are refused with 400 instead of being dropped silently.
- Notes cannot be changed or removed. In a `PATCH`, a note whose `id` already exists is left as it is; every other note is added. Notes are added as comments (visible to the customer); internal notes are made through the REST API.
- In a `PATCH` with `relatedParty`, only the parties listed change.
- Changes go through `RecordService`, so they appear on the timeline and are emitted as CloudEvents like every other change. TMF688 notifications and `/hub` follow in T10.

## TMF632 Party Management v5

Base path: `/tmf-api/partyManagement/v5`. Checked against the official mirror [`TMF632-Party_Management-v5.0.0.oas.yaml`](https://github.com/tmforum-apis/TMF632_PartyManagement/blob/master/TMF632-Party_Management-v5.0.0.oas.yaml). Read, create and update; no delete. The access policies decide who may do what: case managers manage accounts and contacts, customer admins add and change contacts within their own accounts, customers read their own.

### `organization` ↔ `account`

| Organization | Servry `account` |
|---|---|
| `id` | `id` |
| `name` | `name` (required on create, as in `Organization_FVO`) |
| `organizationParentRelationship.organization` | `parent` (`relationshipType: hierarchical`); `null` in a patch removes it |
| `contactMedium` | `phone` as `PhoneContactMedium`. Accounts have no email address; other media are refused |
| `partyCharacteristic` | `industry` and `website` as `StringCharacteristic` |
| `externalReference` | `external_source` (`owner`) and `external_id` (`id`), at most one |

Filters: `id`, `name`, `organizationParentRelationship.organization.id`.

### `individual` ↔ `contact`

| Individual | Servry `contact` |
|---|---|
| `id` | `id` |
| `name`, `formattedName` | `name`. Servry stores one name and does not split it into given and family name |
| `givenName`, `familyNamePrefix`, `familyName` | on create (required, as in `Individual_FVO`) or in a patch with both given and family name: joined into `name` |
| `contactMedium` | `email` (`EmailContactMedium`) and `phone` (`PhoneContactMedium`), one of each; a second entry of the same kind is refused. A merge patch replaces the array, so a medium that is left out is cleared |
| `relatedParty` | role `account`: the organization of the contact |
| `partyCharacteristic` | `isAccountAdmin` (read-only) |

Filters: `id`, `name`, `relatedParty.partyOrPartyRole.id` (the account), `contactMedium.emailAddress`.

## TMF629 Customer Management v5

Base path: `/tmf-api/customer/v5/customer`, read-only. Checked against [`TMF629-Customer_Management-v5.0.1.oas.yaml`](https://github.com/tmforum-apis/TMF629_CustomerManagement/blob/master/TMF629-Customer_Management-v5.0.1.oas.yaml). Every account is a customer: `id` is the account id, `engagedParty` refers to the TMF632 organization, `agreement` lists all contracts the user may see (TMF651, not limited to one page), and `contactMedium` holds the phone number. Filters: `id`, `name`, `engagedParty.id`.

## TMF651 Agreement Management v4

Base path: `/tmf-api/agreementManagement/v4/agreement`, read-only. Version 4 because it is the release TM Forum marks as stable for TMF651; a v5 artifact is listed in the directory but not as stable, and it is not in the official `tmforum-apis` mirror. This follows [`TMF651-Agreement-v4.0.0.swagger.json`](https://github.com/tmforum-apis/TMF651_AgreementManagement/blob/master/TMF651-Agreement-v4.0.0.swagger.json).

| Agreement | Servry `contract` |
|---|---|
| `id`, `name` | `id`, `name` |
| `agreementType` | always `contract` |
| `status` | `inactive` (not active), `pending` (before the start date), `expired` (after the end date), otherwise `active` |
| `agreementPeriod` | `start_date` and `end_date` as UTC date-times (start and end of the day) |
| `engagedParty` | the account, role `customer`, linking to the TMF632 organization |
| `characteristic` | `slaPolicyId`, `slaPolicy` (name) and `coversChildAccounts` |
| `agreementItem` | one item (mandatory in v4, at least one): its `termOrCondition` is the service level (`id` = SLA policy, `description`, `validFor` = the period). Empty item if the user may not see the SLA policy. A Servry contract has no product items |

Filters: `id`, `name`, `engagedParty.id`.

## TMF669 Party Role and TMF672 User Roles and Permissions v5

Read-only views of the [access-control model](../../docs/07-access-control-model.md): which roles users have, and
which permissions the policies give those roles. Nothing is stored for these APIs; every response is computed from
the users (read through `RecordService`) and the loaded policies. Roles are still managed in Servry itself (the
`roles` field of a user, SCIM, or a module), not through these APIs.

**Who sees what:** a user with the role `admin` sees every active user and every role and policy. Anyone else sees
only their own party roles and permission set, the role specifications of their own roles, and the permission
specifications and sets that apply to them, just as `GET /api/access/policies` does. Another user's resource is a 404.

Checked against [`TMF669-Party_Role_Management-v5.0.0.oas.yaml`](https://github.com/tmforum-apis/TMF669_PartyRole/blob/master/TMF669-Party_Role_Management-v5.0.0.oas.yaml)
(SHA-256 `bcd250ef6a3337ef063e572198da1d2c9e7aa1fdd2c0ab8eba87d9fb92dd8645`) and
[`TMF672-User_Role_Permission_Management_API-v5.1.0.oas.yaml`](https://github.com/tmforum-apis/TMF672_UserRolesPermissions/blob/master/TMF672-User_Role_Permission_Management_API-v5.1.0.oas.yaml)
(SHA-256 `7c414020293bc76d12ad8035ac2af8da7dae5766ec78de066e6c9854a21592dd`).

| Resource | Base path | One per | Filters |
|---|---|---|---|
| `partyRole` | `/tmf-api/partyRoleManagement/v5` | user and role; `id` is `<user id>:<role>` (each URI-encoded) | `id`, `name`, `role`, `status`, `engagedParty.id`, `partyRoleSpecification.id` |
| `partyRoleSpecification` | `/tmf-api/partyRoleManagement/v5` | role; `id` is the role name | `id`, `name`, `status` |
| `permissionSpecification` | `/tmf-api/rolesAndPermissionsManagement/v5` | policy and action; `id` is `<policy id>:<action>` | `id`, `name`, `function`, `action` |
| `permissionSpecificationSet` | `/tmf-api/rolesAndPermissionsManagement/v5` | role with policies, plus `*` for policies without roles (every signed-in user) | `id`, `name`, `involvementRole` |
| `permissionSet` | `/tmf-api/rolesAndPermissionsManagement/v5` | user; `id` is the user id | `id`, `user.securityPrincipal.id` |

- **PartyRole:** `role` and `name` are the role, `engagedParty` is the user (`PartyRef` to an `Individual`, without
  `href`: Servry users are not TMF632 individuals), `status` is `active`, and the characteristic `source` says where
  the role comes from: `assigned` (the user's `roles`), `kind` (the user kind, such as `staff` or `customer`) or
  `module` (added at sign-in, such as `customer_admin`). These are the roles the access engine uses.
- **PartyRoleSpecification:** links to the role's `permissionSpecificationSet` when policies name the role.
- **PermissionSpecification:** `function` is the table (`*` for all tables), `action` is `read`, `create`, `update` or
  `delete`, `description` is the policy's description. `specificationCharacteristic` holds `effect` (`allow` or
  `deny`), `module`, `roles`, and where they apply `exceptRoles`, `condition` and `check` (the policy conditions in
  Servry's policy syntax) and `readFields`, `writeFields` or `excludedFields`.
- **PermissionSet:** `user` is the user as `RelatedSecurityPrincipal`; `permission` lists every permission
  specification that applies to the user, with the `permissionSpecificationSet` (role) it comes through. A deny the
  user is exempt from is left out. Whether a permission allows access to a given record still depends on its
  condition, as in Servry.
- Not offered: `POST`, `PATCH` and `DELETE`, `checkPermission`, `/hub` and sorting. Lists are computed in memory
  and paged with `offset` and `limit`; filter on `engagedParty.id` or `user.securityPrincipal.id` to read one user
  without computing every user.

## TMF681 Communication Management v4

Base path: `/tmf-api/communicationManagement/v4/communicationMessage`, read-only (`GET` list and `GET` one). Version 4
because it is the release in the official mirror; TM Forum has not published a v5 OpenAPI file for TMF681. Checked
against [`TMF681-Communication-v4.0.0.swagger.json`](https://github.com/tmforum-apis/TMF681_Communication/blob/master/TMF681-Communication-v4.0.0.swagger.json)
(SHA-256 `6c97c723110b6cc167d34de16936775619c920e07ad4012969fb95dd5b5dec8c`).

One collection over two sources, replies first and then email, each newest first:

| CommunicationMessage | Reply on a case (`case_note`, kind `comment`) | Email (`mail_message`, email module) |
|---|---|---|
| `id` | `note-<note id>` | `email-<message id>` |
| `messageType` | `caseReply` | `email` |
| `subject`, `content` | —, the text | the subject, the text |
| `state` | `completed` | `received`/`sent` → `completed`, `pending` → `initial`, `failed` → `inProgress`, `ignored` → `cancelled`, `dead` → `failed` |
| `sendTime`, `sendTimeComplete` | when it was posted | when it was sent or received |
| `scheduledSendTime`, `tryTimes` | — | next attempt and attempts of outgoing mail |
| `sender`, `receiver` | the author (user id and name) | email addresses |
| `characteristic` | `troubleTicketId`, `troubleTicketHref` | `direction` (`inbound`/`outbound`), `troubleTicketId`, `troubleTicketHref`, `messageId` |

Internal notes are never communication, so they are not shown, not even to staff. Email is staff-only, as in the REST
API (policy `email.message.staff.read`); the raw message never leaves Servry. Filters: `messageType` (`caseReply`,
`email`) and `state`. Sending messages through TMF681 (`POST`) is not supported: post a reply on the case
(REST API or TMF621 `note`), and Servry emails it.

## TMF683 Party Interaction Management v5

Base path: `/tmf-api/partyInteraction/v5/partyInteraction`, read-only. Checked against
[`TMF683-Party_Interaction-v5.0.0.oas.yaml`](https://github.com/tmforum-apis/TMF683_PartyInteraction/blob/master/TMF683-Party_Interaction-v5.0.0.oas.yaml)
(SHA-256 `e9a22119793701f1c83d167f80d4fd3c6e612eddaceed2d59ac56a552dc0415d`).

Every case is one interaction: the customer reached out through a channel. The `id` is the case number, as in TMF621.

| PartyInteraction | Servry `case` |
|---|---|
| `direction` | always `inbound` |
| `reason`, `description` | `subject`, `description` |
| `status` | `new` → `opened`; `in_progress`, `awaiting_customer` → `inProgress`; `resolved`, `closed`, `cancelled` → `completed` |
| `interactionDate` | start = created; end = closed or resolved, once completed |
| `creationDate`, `lastUpdate` | `created_at`, `updated_at` |
| `relatedChannel` | role `interactionChannel`, channel = `channel` (`portal`, `email`, `phone`, `chat`, `api`) |
| `relatedParty` | the account (role `customer`, TMF632 organization) and the contact (role `reporter`, TMF632 individual) |
| `interactionItem` | one item whose entity is the TMF621 trouble ticket |

Filters: `id`, `status`, `direction`, `relatedChannel.channel.id`, and `creationDate`/`lastUpdate` with `.gt`, `.gte`,
`.lt`, `.lte`. Sort: `id`, `creationDate`, `lastUpdate`.

## TMF623 SLA Management v2

Base path: `/tmf-api/slaManagement/v2`, read-only. TMF623 v2.0.0 is the latest release; TM Forum publishes it as a
specification document (R14.5) without an OpenAPI file, so this follows the resource model in that document. For the
same reason it is not listed in the ODA Component's `exposedAPIs`.

**`sla`** is an SLA policy (`sla_policy`): `id`, `name`, `description`, `state` (`active`/`inactive`) and a `rule` per
priority and deadline: `id` `p<priority>-response` or `p<priority>-resolution`, `metric` `responseTime` or
`resolutionTime`, `unit` `businessMinutes` (or `minutes` for a 24x7 policy), `referenceValue` the target time,
`operator` `.le`. Filters: `id`, `name`.

**`slaViolation`** is a deadline of an open case that has passed: `<case number>-response` while there is no first
response, `<case number>-resolution` while the case is not resolved and not waiting for the customer (waiting pauses
the SLA). This is the same rule as the Prometheus metric `servry_cases_sla_breached`. A violation has `date` (the
deadline), `sla` (the policy, only for users who may see it), `relatedParty` (account and contact) and `violation`
(`rule`, `referenceValue`, `operator`, `actualValue` = minutes used, and a `comment` with the TMF621 ticket). Response
violations come first, then resolution violations, earliest deadline first. Filter: `sla.id`.

Limit: deadlines missed by cases that are resolved or closed by now are not listed. They show as `missed` in the
`response_sla` and `resolution_sla` fields of a case in the REST API.

## TMF621 notifications: `/hub`

Subscriptions follow the TM Forum hub/listener pattern of TMF621 v5, with events in the TMF688 event format.

| Operation | |
|---|---|
| `POST /tmf-api/troubleTicket/v5/hub` | Subscribe: `callback` (required) and optional `query` (`eventType=A,B`). The signed-in user is the subscriber. 201 with the `Hub` |
| `GET /tmf-api/troubleTicket/v5/hub/{id}` | Own subscription |
| `DELETE /tmf-api/troubleTicket/v5/hub/{id}` | Cancel (204); pending notifications are dropped |

- **Events:** `TroubleTicketCreateEvent`, `TroubleTicketStatusChangeEvent`, `TroubleTicketAttributeValueChangeEvent` (a change to a field the user can set, or a new note) and `TroubleTicketDeleteEvent`. `TroubleTicketResolvedEvent` and `TroubleTicketInformationRequiredEvent` are not sent; a resolve is a status change.
- **Delivery:** `POST <callback>/listener/<eventType in lowerCamelCase>` with `{ eventId, eventTime, eventType, timeOccurred, domain, event: { troubleTicket }, @type }`. Any 2xx is success.
- **Permissions:** checked at delivery, as the subscriber: no notification for a ticket they may not read now, and the ticket contains only the fields they may see (the same translation as `GET`). A change they may not see sends nothing: an attribute change needs at least one changed field they may read, a new note needs read access to that note (internal work notes never reach customers). A notification carries the ticket as it is at delivery. For a ticket deleted in the meantime, only the delete event is sent (with the ticket as it was).
- **Private:** `tmf_hub` and `tmf_hub_delivery` emit no CloudEvents, so callbacks never reach the shared event stream.
- **Queue:** `tmf_hub_delivery`, written in the transaction of the change by hooks, so a rolled-back change sends nothing. The `HubDispatcher` (started by the server) delivers per subscription in order, retries with backoff (1 s doubling, at most 5 minutes) and gives up after 20 attempts (`dead`). Delivered and skipped notifications are removed after 7 days.
- **Callback security:** `https` only; in development mode (`SERVRY_DEV=1`) also `http`, but only to loopback addresses on the same machine, no credentials in the URL, and no private, loopback, link-local or other reserved addresses unless `SERVRY_TMF_HUB_ALLOW_PRIVATE=1`. The check runs when subscribing (also through the REST API) and again after DNS resolution at every delivery; redirects are not followed; timeout 10 s.
- With more than one replica, one replica at a time delivers: the holder of the `tmf.hub` lease (T05). Another replica takes over when it stops or after 30 seconds without renewal.
