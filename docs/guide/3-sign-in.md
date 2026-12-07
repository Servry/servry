# 3. Sign-in

At the end of this chapter people sign in to Servry with your identity provider through OpenID Connect (OIDC),
your first administrator signs in that way too, and, if you want, your provider keeps users and groups in Servry in
step through SCIM. Any standard OIDC provider works, such as Keycloak, Dex, Authentik or Microsoft Entra ID.
Provider-specific steps are in [Sign-in: providers](../sign-in.md#providers).

Without a provider, people sign in with an API token on the sign-in page (**Sign in with token**). That is fine to
try Servry, but not for a team: tokens do not expire on their own.

The examples use the `api` helper from [chapter 2](2-configure.md).

## Register Servry at your provider

Create an OIDC client (also called an application) with:

- the **Authorization Code** flow, with PKCE (`S256`) allowed;
- **redirect URI** `https://servry.example.org/api/auth/oidc/callback`;
- **post-logout redirect URI** `https://servry.example.org/` (if the provider has one);
- a **client secret** (confidential client). A public client without a secret works too.

Write down the **issuer** (the provider's address exactly as it appears in its tokens, for example
`https://id.example.org/realms/example`), the **client id** and the **client secret**. Check the issuer: this must
return a JSON document.

```bash
curl -fsS https://id.example.org/realms/example/.well-known/openid-configuration | head -c 200
```

## Turn on OIDC in Servry

Create a session key, which signs the Servry session cookie:

```bash
openssl rand -base64 48
```

- **Compose:** add to `.env` and run `docker compose up -d`:

  ```bash
  SERVRY_OIDC_ISSUER=https://id.example.org/realms/example
  SERVRY_OIDC_CLIENT_ID=servry
  SERVRY_OIDC_CLIENT_SECRET=<client secret>
  SERVRY_OIDC_REDIRECT_URI=https://servry.example.org/api/auth/oidc/callback
  SERVRY_SESSION_SECRET=<session key>
  SERVRY_OIDC_NAME=Example ID        # text on the button: "Sign in with Example ID"
  ```

- **Helm:** put both secrets in a Secret, then set the `oidc` values:

  ```bash
  kubectl create secret generic servry-oidc \
    --from-literal=client-secret='<client secret>' --from-literal=session-secret='<session key>'
  ```

  ```yaml
  oidc:
    enabled: true
    issuer: https://id.example.org/realms/example
    clientId: servry
    redirectUri: https://servry.example.org/api/auth/oidc/callback
    secret: { name: servry-oidc }
    name: Example ID
  ```

**Check:** the sign-in page now shows **Sign in with Example ID**. The address Servry runs on must be the address in
the redirect URI; otherwise the provider refuses the sign-in.

## Who may sign in

Servry links a sign-in to a Servry user by the provider's **subject** (`sub` in the ID token), never by email
address. A person whose subject is not linked to a user is refused. Choose one of these ways to link people:

1. **Create users at their first sign-in.** Set `SERVRY_OIDC_AUTO_CREATE=staff` (Helm: `oidc.autoCreate: staff`).
   Everyone who can sign in at your provider for this client gets a Servry user without roles: they see
   colleagues and SLA policies, but no cases or customers until you give them roles. Use `customer` instead for a portal where only customers sign in. Limit who
   may use the client at the provider.
2. **Roles and groups from the provider.** With `SERVRY_OIDC_ROLE_MAP` and `SERVRY_OIDC_GROUP_MAP`, roles and team
   memberships follow a claim in the token at every sign-in, for example
   `SERVRY_OIDC_ROLE_MAP={"servry-admins":["admin"],"helpdesk":["agent"]}`. The claim is `groups` by default
   (`SERVRY_OIDC_GROUPS_CLAIM`). See [users, roles and groups](../sign-in.md#users-roles-and-groups).
3. **Provision users with SCIM** (below). Users exist before their first sign-in, and are linked when their SCIM
   `externalId` equals their subject.

### Your first administrator

The administrator from chapter 1 has only a token. To let yourself sign in with the provider as administrator:

- **With automatic creation:** sign in once with the provider. Then, with the administrator token, give your new
  user the role `admin`:

  ```bash
  ME=$(api -G "$SERVRY/api/t/user" --data-urlencode 'filter={"email":"you@example.org"}' \
    | sed -n 's/^{"rows":\[{"id":"\([^"]*\)".*/\1/p')
  api -X PATCH "$SERVRY/api/t/user/$ME" -d '{"roles": ["admin"]}'
  ```

- **Without automatic creation:** look up your subject at the provider (Keycloak: the user's **ID**; Entra ID:
  the **Object ID** with `SERVRY_OIDC_SUBJECT_CLAIM=oid`, otherwise the `sub` from a decoded ID token) and create
  an administrator with it:

  ```bash
  docker compose exec servry node apps/server/src/cli.ts create-admin \
    --name "Your Name" --email you@example.org --oidc-subject '<subject>'
  ```

  With Helm: `kubectl exec deploy/servry -- node apps/server/src/cli.ts create-admin ...`.

**Check:** sign out, sign in with the provider, and open the menu: as administrator you see **Users** and the
other configuration tables. `api "$SERVRY/api/me"` with a token of someone else shows their roles.

Keep the administrator token from chapter 1 in a safe place for emergencies, for example when the provider is
down: API tokens keep working without it.

## Keep users and groups in step with SCIM (optional)

When your provider supports SCIM 2.0 provisioning (Entra ID, Okta, Authentik, Keycloak with an extension), it can
create, change and deactivate Servry users and groups for you. Deactivating someone at the provider then ends
their access to Servry at once.

1. Create the SCIM token (running it again replaces the token):

   ```bash
   docker compose exec servry node apps/server/src/cli.ts create-scim-token
   ```

2. At the provider, set the SCIM base URL to `https://servry.example.org/scim/v2` and the token as bearer token.
   Set the user's `externalId` to the same value as the subject in the ID token, so the first sign-in links them.

**Check:**

```bash
curl -fsS -H "Authorization: Bearer <SCIM token>" "$SERVRY/scim/v2/Users?count=1"
```

returns a `ListResponse`. Users created through SCIM have no roles; give them roles in Servry or with
`SERVRY_OIDC_ROLE_MAP`. What the token may and may not do is in [SCIM](../scim.md).

## Tools and workflow engines

Scripts, n8n, Temporal workers and other tools use an API token of a Servry user with the roles they need
([chapter 4](4-integrate.md)). If they already get access tokens from your provider (client credentials), set
`SERVRY_OIDC_AUDIENCE` to the audience of those tokens and Servry accepts them too. The token's subject must be
linked to a Servry user, as above.
