---
type: added
pr: 90
breaking: false
---
`node apps/server/src/cli.ts create-token --email <address>` issues a new API token for an active administrator, for when the token from `create-admin` or the installer was lost; the previous token stops working. The installer points to it when the administrator already exists.
