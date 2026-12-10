# Sign-in

Servry has three ways to sign in:

| Who | How |
|---|---|
| People in the web interface | **OpenID Connect** (OIDC) with any standard provider, such as Keycloak, Dex, Authentik or Microsoft Entra ID. Or an API token, for an installation without a provider. |
| Tools, scripts and workflow engines | An **API token** from an administrator (`Authorization: Bearer servry_...`), or an **access token (JWT)** from the OIDC provider when `SERVRY_OIDC_AUDIENCE` is set. |
| Local demo only | The user switcher of development mode (`SERVRY_DEV=1`). It is not authentication. |

Every way leads to the same Servry user and the same [access-control model](07-access-control-model.md): a
token or session never grants more than that user may do.

## How OIDC sign-in works

1. **Sign in with …** on the sign-in page sends the browser to the provider with the Authorization Code flow,
   PKCE (`S256`), a random `state` and a random `nonce`. They are kept for ten minutes in a signed, `HttpOnly`
   cookie limited to `/api/auth/oidc`.
2. The provider sends the browser back to `/api/auth/oidc/callback`. Servry checks the `state` (each one works
   once), exchanges the code at the token endpoint with the PKCE verifier and checks the ID token: the
   signature against the provider's JSON Web Key Set (RS256, PS256 or ES256 and their longer variants; never
   `none` or HMAC), `iss`, `aud`, `exp`, `nbf` and the `nonce`.
3. Servry finds the user whose **OIDC subject** (`user.oidc_subject`) equals the token's `sub`, and sets its
   own session cookie: signed with `SERVRY_SESSION_SECRET`, `HttpOnly`, `SameSite=Lax` and `Secure` when the
   redirect URI is https. The provider's tokens are not stored.
4. Every request loads the user again, so deactivating a user in Servry ends their access at once. A request
   that changes data with only the session cookie must come from Servry's own pages (`Sec-Fetch-Site`, or
   `Origin` against `Host`).
5. **Sign out** removes the session cookie and, when the provider has an `end_session_endpoint`, sends the
   browser there with `post_logout_redirect_uri` set to the Servry address.

Keys are fetched through the discovery document (`<issuer>/.well-known/openid-configuration`) and cached for an
hour. A token signed with an unknown key id makes Servry fetch the key set again (at most every 30 seconds), so
key rotation at the provider needs no restart.

### Users, roles and groups

- **Linking.** A user signs in when their Servry user has the provider's `sub` as **OIDC subject**.
  Administrators set it on the user record (it is visible only to them), or create the first administrator
  with it: `node apps/server/src/cli.ts create-admin --name "Admin" --email admin@example.org --oidc-subject <sub>`.
  Servry never links on email address, because an email address can change hands. A user provisioned through
  [SCIM](scim.md) is linked at the first sign-in when their `externalId` equals the token's subject.
- **Subject claim** (`SERVRY_OIDC_SUBJECT_CLAIM`): the claim that identifies the user, `sub` by default. With
  Entra ID and SCIM, use `oid`, the object id that Entra also sends as externalId.
- **Automatic creation** (`SERVRY_OIDC_AUTO_CREATE=staff` or `customer`): an unknown `sub` gets a new user at
  its first interactive sign-in, with the name and verified email from the ID token. It is off by default.
  Access tokens on the API never create users.
- **Roles from a claim** (`SERVRY_OIDC_ROLE_MAP`): claim values mapped to Servry roles. When set, the roles of
  the user follow the claim at every sign-in, plus `SERVRY_OIDC_DEFAULT_ROLES`. Without a map, roles are
  managed in Servry.
- **Groups from a claim** (`SERVRY_OIDC_GROUP_MAP`): claim values mapped to Servry group ids. When set,
  membership of the mapped groups follows the claim at every sign-in; groups that are not in the map are left
  alone.

Creating users and changing roles or memberships goes through the normal record service, so it appears on the
timeline and is sent as CloudEvents like every other change.

## Configuration

| Variable | Meaning |
|---|---|
| `SERVRY_OIDC_ISSUER` | The issuer exactly as the provider writes it in `iss`. Setting it turns OIDC on. |
| `SERVRY_OIDC_CLIENT_ID` | The client id registered at the provider. |
| `SERVRY_OIDC_CLIENT_SECRET` or `SERVRY_OIDC_CLIENT_SECRET_FILE` | The client secret (sent as `client_secret_basic`). Leave it out for a public client; PKCE is always used. |
| `SERVRY_OIDC_REDIRECT_URI` | `https://<your Servry address>/api/auth/oidc/callback`, registered at the provider. |
| `SERVRY_SESSION_SECRET` or `SERVRY_SESSION_SECRET_FILE` | Key for the session cookie, at least 32 bytes, for example `openssl rand -base64 48`. Changing it signs everybody out. |
| `SERVRY_SESSION_HOURS` | Lifetime of a session, default `8`. |
| `SERVRY_OIDC_SCOPES` | Default `openid profile email`; add `groups` for providers that need it. |
| `SERVRY_OIDC_AUDIENCE` | Accept access tokens (JWT) on the API whose `aud` is one of these values (space- or comma-separated). Empty: off. |
| `SERVRY_OIDC_AUTO_CREATE` | `off` (default), `staff` or `customer`. |
| `SERVRY_OIDC_DEFAULT_ROLES` | Roles for new users, and the base roles when a role map is set. |
| `SERVRY_OIDC_GROUPS_CLAIM` | The claim with group or role names, default `groups`. A dotted name reaches a nested claim, such as `realm_access.roles`. |
| `SERVRY_OIDC_ROLE_MAP` | JSON, for example `{"servry-admins":["admin"],"helpdesk":["agent"]}`. |
| `SERVRY_OIDC_GROUP_MAP` | JSON, for example `{"helpdesk-nl":["g-support"]}`. |
| `SERVRY_OIDC_SUBJECT_CLAIM` | The claim that identifies the user, default `sub`; `oid` for Entra ID with SCIM. |
| `SERVRY_OIDC_NAME` | Text on the button: "Sign in with …". |

In the Helm chart, set `oidc.enabled`, `oidc.issuer`, `oidc.redirectUri` and `oidc.secret.name` (an existing
Secret with the keys `client-secret` and `session-secret`); the other settings are under `oidc` in
[values.yaml](../deploy/helm/servry/values.yaml).

Servry stays reachable when the provider is down: people who are signed in keep working until their session
ends, and API tokens keep working.

## Providers

### Keycloak

- Issuer: `https://<keycloak>/realms/<realm>`.
- Create an OpenID Connect client with **Client authentication** on and only **Standard flow** enabled. Set
  **Valid redirect URIs** to the callback URL and **Valid post logout redirect URIs** to the Servry address.
  Under **Advanced**, set **Proof Key for Code Exchange Code Challenge Method** to `S256`.
- Groups: add a **Group Membership** mapper to the client's dedicated scope with token claim name `groups` and
  **Full group path** off. Or use realm roles with `SERVRY_OIDC_GROUPS_CLAIM=realm_access.roles`.
- API access tokens: add an **Audience** mapper with a custom audience such as `servry-api`, and set
  `SERVRY_OIDC_AUDIENCE=servry-api`.

### Dex

- Issuer: the `issuer` in the Dex configuration.
- Add a static client with `id`, `secret` and `redirectURIs: [https://<servry>/api/auth/oidc/callback]`.
- Groups come from the upstream connector (for example LDAP or GitHub teams). Request them with
  `SERVRY_OIDC_SCOPES="openid profile email groups"`.
- Dex has no end-session endpoint, so **Sign out** ends only the Servry session. For tools and scripts, use
  Servry API tokens.

### Microsoft Entra ID

- Issuer: `https://login.microsoftonline.com/<tenant-id>/v2.0`.
- Register an application with a **Web** redirect URI (the callback URL) and a client secret. Set the front-channel
  logout URL or post-logout redirect to the Servry address.
- Groups: under **Token configuration**, add a groups claim. Entra sends group **object ids**, so the keys of
  `SERVRY_OIDC_ROLE_MAP` and `SERVRY_OIDC_GROUP_MAP` are object ids. Choose **Groups assigned to the
  application** to stay below Entra's limit of 200 groups per token; Servry does not follow the overage link.
  App roles work too, with `SERVRY_OIDC_GROUPS_CLAIM=roles`.
- API access tokens: under **Expose an API**, set an application ID URI and set `requestedAccessTokenVersion`
  to `2` in the manifest, so tokens carry the v2 issuer above. Their `aud` is then the application (client) id;
  put that in `SERVRY_OIDC_AUDIENCE`.

## When a sign-in is refused

Servry logs why it refused a sign-in, without the token or the subject itself, which may be personal data:

| Log message | What to do |
|---|---|
| `missing, expired, reused or mismatched state` | The sign-in took longer than 10 minutes, or the browser blocked the login cookie. Try again. |
| `expired`, `not yet valid`, `wrong audience`, `wrong issuer`, `invalid signature`, … | Check `SERVRY_OIDC_ISSUER`, `SERVRY_OIDC_CLIENT_ID` and the server clock. |
| `the token has no '<claim>' claim` | `SERVRY_OIDC_SUBJECT_CLAIM` names a claim the provider does not send. |
| `no Servry user is linked to this subject` | Link a user (**OIDC subject**) or turn on `SERVRY_OIDC_AUTO_CREATE`. |
| `more than one Servry user is linked to the same subject` | Remove the subject from all but one user. |
| `the linked Servry user is deactivated` | Activate the user (attribute `servry.user` holds its id) if this is intended. |

The attribute `servry.oidc.subject_ref` holds the first 12 hex characters of the SHA-256 of the subject. To check
whether a refusal belongs to a known subject, compute it: `printf %s '<sub>' | sha256sum | cut -c1-12`.

## Not in this version

- Front-channel and back-channel logout from the provider: a session ends at **Sign out**, when it expires or
  when the user is deactivated in Servry.
- More than one provider at a time.
- With more than one Servry replica, a reused `state` is only refused by the replica that saw it first. The
  provider still refuses the reused authorization code, so the sign-in fails anyway.
