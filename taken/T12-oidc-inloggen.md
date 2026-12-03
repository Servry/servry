# T12 — Inloggen via OIDC (Keycloak, Dex, Entra)

status: open
door: —
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: T01

## Doel
Gebruikers loggen in via een OIDC-provider; API-aanroepen kunnen met een access token (JWT) van die provider. Zonder npm-pakketten.

## Scope
- **Discovery** (`/.well-known/openid-configuration`) en **JWKS** (met cache en sleutelrotatie).
- **Webinterface:** Authorization Code met PKCE, `state` en `nonce`; ID-token controleren (handtekening RS256/ES256 met `node:crypto`, `iss`, `aud`, `exp`, `nonce`); sessie in een ondertekende cookie (`HttpOnly`, `Secure`, `SameSite=Lax`), sleutel uit een geheim; uitloggen.
- **API:** `Authorization: Bearer <JWT>` naast de bestaande API-tokens; controle zoals hierboven, met een ingestelde `audience`.
- **Gebruikers:** koppelen op `sub` (nieuw veld), optioneel automatisch aanmaken met een standaardrol; groepen of rollen uit een claim vertalen naar Servry-groepen en -rollen via configuratie.
- De gebruikerswisselaar blijft alleen in ontwikkelmodus.
- Configuratie via omgevingsvariabelen en Helm-values.

## Acceptatiecriteria
- Tests met een nep-provider (eigen sleutels, eigen discovery): geldige login, verlopen token, verkeerde `aud`, verkeerde handtekening, hergebruikte `state`, sleutelrotatie.
- Documentatie voor Keycloak, Dex en Entra (welke instellingen).
