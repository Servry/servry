---
type: added
pr: 77
breaking: false
---
Notifications: users are notified when a case is assigned to them, when the status of their case changes, and when the other party replies. Nobody is notified about their own action or about a record they may not read. The web interface has a bell with the number of unread notifications; the API is `GET /api/notifications`, `POST /api/notifications/<id>/read`, `POST /api/notifications/read-all` and `/api/notifications/preferences`. Staff can have notifications emailed (off by default; needs the email module and SMTP), with a link when `SERVRY_PUBLIC_URL` is set. New table `notification`, new user field `notify_email`, and a new CloudEvent type `io.servry.notification.created`. See `docs/notifications.md`.
