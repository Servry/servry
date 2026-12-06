---
type: added
pr: 52
breaking: false
---
Choose which modules an installation loads with `SERVRY_MODULES` (Helm: `servry.modules`), for example `case-management,tmf-api`; core is always on and without the variable every module loads as before. `node apps/server/src/main.ts modules` shows what each module solves, what it needs and whether it is on, `/api/meta` lists the same per module, and every package has a setup guide. Modules can now bring background services, so the TM Forum `/hub` dispatcher only runs when the TM Forum module is loaded.
