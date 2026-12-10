---
type: changed
pr: 105
breaking: false
---
OIDC sign-in: the log now says why a sign-in was refused in every case, including a deactivated user (with its Servry id in `servry.user`), and carries `servry.oidc.subject_ref`, the first 12 hex characters of the SHA-256 of the subject, so an operator can match a refusal to a subject without the subject (often an e-mail address) being logged. docs/sign-in.md lists the messages and what to do.
