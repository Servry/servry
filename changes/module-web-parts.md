---
type: changed
pr: 53
breaking: false
---
Modules now bring their own pages to the web workspace: the case list and case page come with Case Management and the connector buttons with CRM connectors, so an installation without those modules shows no pages for them. Module pages are served at `/modules/<name>/` and listed in `/api/meta`; see `apps/web/README.md` to add pages to your own module.
