---
type: added
pr: 57
---
Sign-in through OpenID Connect with any standard provider, such as Keycloak, Dex, Authentik or Microsoft Entra ID: Authorization Code with PKCE in the web interface, a signed session cookie, and optionally access tokens (JWT) from the provider on the REST API next to Servry API tokens. Users are linked on the new `oidc_subject` field; they can be created at the first sign-in, and roles and group memberships can follow a claim. Configure it with the `SERVRY_OIDC_*` variables or `oidc` in the Helm chart; see docs/sign-in.md.
