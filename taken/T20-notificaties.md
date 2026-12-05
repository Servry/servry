# T20 — Notifications

status: open
door: —
oplevering: Servry 1.0 · milestone workspace and channels
afhankelijk van: T18

## Goal
Users get a notification on assignment, a status change and a reply from the other party: in the web interface and by email.

## Scope
- A `notification` table (user, kind, record, read at); created by hooks.
- API: list, mark as read. Everyone sees only their own notifications.
- Email through T18, with preferences per user.
- Web interface: a bell with the number of unread notifications.

## Acceptance criteria
- Tests: who gets which notification; nobody gets notifications about records they may not read.
