# T12 — Sign-in through OIDC (Keycloak, Dex, Entra)

status: open
door: —
oplevering: Servry 1.0 · milestone production-ready
afhankelijk van: T01

## Goal
Users sign in through an OIDC provider; API calls can use an access token (JWT) from that provider. Without npm packages.

## Scope
- **Discovery** (`/.well-known/openid-configuration`) and **JWKS** (with a cache and key rotation).
- **Web interface:** Authorization Code with PKCE, `state` and `nonce`; verify the ID token (signature RS256/ES256 with `node:crypto`, `iss`, `aud`, `exp`, `nonce`); the session in a signed cookie (`HttpOnly`, `Secure`, `SameSite=Lax`), with the key from a secret; sign-out.
- **API:** `Authorization: Bearer <JWT>` next to the existing API tokens; verification as above, with a configured `audience`.
- **Users:** link on `sub` (new field), optionally create automatically with a default role; translate groups or roles from a claim into Servry groups and roles through configuration.
- The user switcher stays development-mode only.
- Configuration through environment variables and Helm values.

## Acceptance criteria
- Tests with a fake provider (own keys, own discovery): valid sign-in, expired token, wrong `aud`, wrong signature, reused `state`, key rotation.
- Documentation for Keycloak, Dex and Entra (which settings).
