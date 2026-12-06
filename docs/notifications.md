# Notifications

A notification is a short message to one user about a record, such as "Assigned to you: CS0000123 Printer offline".
The web interface shows them under the bell in the top bar, with the number of unread ones. Staff can also have
them emailed.

## Who gets what

| Event | Who is notified |
|---|---|
| A case is assigned to someone (on creation or later) | The new assignee |
| The status of a case changes | The assignee and the requester (the portal user of the case's contact) |
| Staff post a reply on a case (not an internal note) | The requester |
| The requester replies, in the portal or by email | The assignee |

Two rules always apply:

- **Nobody is notified about their own action.**
- **Nobody is notified about a record they may not read.** Servry checks this with the user's own permissions at the
  moment of the change. For example, a requester hears nothing about a confidential case, and an inactive user gets
  nothing.

## API

Everyone sees and changes only their own notifications (policy `core.notification.own`). Only the system creates
them.

| Request | What it does |
|---|---|
| `GET /api/notifications` | The 50 newest: `{"items": [...], "unread": 3}`. Add `?unread=1` for unread ones only |
| `POST /api/notifications/<id>/read` | Marks one as read |
| `POST /api/notifications/read-all` | Marks all as read: `{"marked": 3}` |
| `GET /api/notifications/preferences` | `{"email": false}` |
| `PUT /api/notifications/preferences` | `{"email": true}` turns email on for the signed-in user |

A notification has these fields:

- `kind`: `assigned`, `status_changed` or `reply`;
- `record_table` and `record_id`;
- `title`;
- `actor`: who caused it;
- `read_at`.

The generic table API (`/api/t/notification`) works too, under the same policy. Every new notification also emits the
usual CloudEvent (`io.servry.notification.created`), so an external tool can forward notifications to a chat
service, for example.

## By email

With the [email module](email.md) and an SMTP relay, staff who turn on *Also email my notifications* under the bell
get each notification by email too. It is off by default.

Requesters are not emailed through notifications: they already get the case mail of the email module (confirmation,
replies, resolution), and a second message would repeat it.

Set `SERVRY_PUBLIC_URL` (for example `https://servry.example.org`) to put a link to the record in the email.
