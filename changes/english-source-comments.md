---
type: changed
pr: 39
breaking: false
---
The remaining Dutch texts are now in English: the "Why do I have access?" explanation shows `not:` and `empty`
instead of `niet:` and `leeg`, `/readyz` answers `shutting down` during shutdown, the PostgreSQL driver's withheld
error detail and unexpected-authentication error are in English, the `process_resident_memory_bytes` help text is
in English, CRM sync errors name a `contact` instead of a `contactpersoon`, the Helm chart's validation messages and
PrometheusRule alert texts are in English, and the demo users have `@example.test` email addresses. Source
comments, test names and the driver READMEs are translated too. Stored values, identifiers, event types and
payloads are unchanged.
