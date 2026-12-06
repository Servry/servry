# User provisioning with SCIM

Servry serves SCIM 2.0 ([RFC 7643](https://www.rfc-editor.org/rfc/rfc7643) and
[RFC 7644](https://www.rfc-editor.org/rfc/rfc7644)) at `/scim/v2`, so an identity provider can create, change
and deactivate users and groups. Sign-in itself goes through [OpenID Connect](sign-in.md); SCIM keeps the people
and groups in Servry in step with the provider, also before someone signs in for the first time.

## Set up

1. Create the SCIM token:

   ```bash
   node apps/server/src/cli.ts create-scim-token
   ```

   This creates the system user `scim` with the role `scim` when it does not exist yet, and prints a new token.
   Only its hash is stored; running the command again replaces the token. In Kubernetes run it with
   `kubectl exec deploy/<name> -- node apps/server/src/cli.ts create-scim-token`.
2. In the identity provider, set the SCIM base URL to `https://<your Servry address>/scim/v2` and the token as a
   bearer token.

## What the SCIM token may do

The token belongs to an ordinary Servry user, so the [access-control model](07-access-control-model.md) decides
what it may do, through the policies `core.user.scim-read`, `core.user.scim`, `core.group.scim` and
`core.group_member.scim`:

- create and change **staff and customer users**: name, email, user name, external id and active;
- create, rename and delete **groups**, and manage their **members**.

It cannot change roles, kinds, API tokens or system users, and it cannot read cases or any other data. Every
change goes through the record service: it appears on the timeline with SCIM as the actor and is sent as a
CloudEvent like every other change. An administrator's API token can also call SCIM, for example to test.

## Mapping

| SCIM | Servry |
|---|---|
| User `id` | `user.id` |
| `userName` | `user.user_name` (unique) |
| `externalId` | `user.external_id` |
| `displayName`, else `name.formatted`, else `name.givenName` + `name.familyName` | `user.name` |
| `emails` (primary, else work, else the first) | `user.email` |
| `active` | `user.active` |
| `groups` (read-only) | memberships |
| Group `displayName` | `group.name` |
| Group `externalId` | `group.external_id` |
| Group `members` | `group_member` records |

New users are staff without roles. Give them roles in Servry, or let roles follow a claim at sign-in with
`SERVRY_OIDC_ROLE_MAP` ([sign-in](sign-in.md#users-roles-and-groups)). Attributes that Servry does not store,
such as the enterprise extension or `title`, are accepted and ignored.

**Linking to sign-in.** At the first OIDC sign-in of a user without an OIDC subject, Servry links the user whose
`externalId` equals the identifying claim of the token (`sub`, or the claim in `SERVRY_OIDC_SUBJECT_CLAIM`).
Set the provider's externalId to the same value the ID token carries.

**Deactivating.** `active: false` ends access at once: the next request of that user, with a session or a token,
is refused. `DELETE /Users/{id}` also deactivates the user rather than removing them, because cases and
timelines keep referring to them; it ends their group memberships and frees `userName` and `externalId` for a
new account. `DELETE /Groups/{id}` removes the group and its memberships, unless cases still use the group: then
the members are removed and the answer is `409` with `scimType: mutability`.

## Supported operations

- `GET /ServiceProviderConfig`
- `GET /Users` and `GET /Groups` with `filter` of the form `<attribute> eq "<value>"` on `userName`,
  `externalId`, `id` and `emails.value` (users) or `displayName`, `externalId` and `id` (groups), and paging with
  `startIndex` and `count` (at most 200). `excludedAttributes=members` leaves out group members.
- `GET`, `POST`, `PUT`, `PATCH` and `DELETE` on `/Users/{id}` and `/Groups/{id}`.
- `PATCH` with `add`, `replace` and `remove` (any capitalisation), with or without `path`, including
  `emails[type eq "work"].value`, `name.givenName`, `name.familyName` and `members[value eq "<id>"]`, and string
  booleans such as `"False"`.
- Errors in the SCIM error format, with `scimType` where RFC 7644 defines one (`uniqueness`, `invalidFilter`,
  `invalidSyntax`, `invalidValue`, `invalidPath`, `noTarget`, `mutability`).

Not supported: bulk operations, sorting, ETags, `/Schemas`, `/ResourceTypes` and `/Me`.

## Providers

### Microsoft Entra ID

- In the enterprise application of Servry, under **Provisioning**, choose **Automatic**, set the tenant URL to
  the SCIM base URL and the secret token to the SCIM token, and test the connection.
- Keep the default mappings for `userName`, `active`, `displayName`, `emails[type eq "work"].value`,
  `name.givenName` and `name.familyName`. Map `externalId` to `objectId`, and set
  `SERVRY_OIDC_SUBJECT_CLAIM=oid`, so a provisioned user is linked at the first sign-in (Entra's `sub` is
  different for every application and does not match the object id).
- Group provisioning maps `displayName` and `members`; the `externalId` of a group can be mapped to `objectId`.

### Keycloak

Keycloak's own SCIM API makes Keycloak a SCIM *server*; it does not push users to other applications. To
provision Servry from Keycloak, use a SCIM client extension for Keycloak that sends users and groups to an
external SCIM endpoint, and configure it with the SCIM base URL and the token. Set the extension's externalId to
the Keycloak user id, which is the `sub` in Keycloak's ID tokens.
