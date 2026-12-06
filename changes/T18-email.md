---
type: added
pr: 76
breaking: false
---
Email in and out (new module `email`). A mail relay such as Postfix posts incoming mail to `POST /api/mail/inbound` with an inbox token; Servry links it to a case by Message-ID or the case number in the subject, adds it as a reply, or opens a new case for a known contact. Automatic mail (auto-replies, bounces, lists) is ignored, so no mail loops start. Case confirmations, staff replies and resolutions go out through any SMTP relay (`SERVRY_SMTP_*`, STARTTLS or TLS, AUTH PLAIN or LOGIN) with templates per event, in one thread per case, with retries. Servry has its own SMTP client and MIME parser in `@servry/core`. See `docs/email.md`.
