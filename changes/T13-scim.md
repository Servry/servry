---
type: added
pr: 59
---
User provisioning with SCIM 2.0 at `/scim/v2`: identity providers such as Microsoft Entra ID create, change, deactivate and delete users and groups, including group members. Create the token with `node apps/server/src/cli.ts create-scim-token`; it can only manage people and groups, never roles or tokens. Users get the new fields `user_name` and `external_id`, groups get `external_id`. A provisioned user is linked at the first OIDC sign-in when their externalId equals the token's subject, and the new `SERVRY_OIDC_SUBJECT_CLAIM` (Helm: `oidc.subjectClaim`) chooses that claim, for example `oid` for Entra ID. See docs/scim.md.
