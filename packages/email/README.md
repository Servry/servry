# @servry/email — Email in and out

## Problem it solves

Many customers write an email rather than log in to a portal. Without a link, someone copies each email into a case
and copies each answer back. This module turns incoming mail into cases and replies, and emails customers the
service desk's replies and resolutions, in one thread per case.

## What is in it

- **Webhook** `POST /api/mail/inbound`: a mail relay such as Postfix posts the raw message (RFC 5322) with the
  inbox's token.
- **Inboxes** (`mail_inbox`, configuration): the address, the sender name, who may open new cases, an account for
  unknown senders and an assignment group.
- **Templates** (`mail_template`, configuration): subject and text for *case created*, *reply* and *resolved*; built-in
  text when there is none.
- **Mail log and outbox** (`mail_message`): every message in and out, with its status; staff see the mail of cases
  they may read.
- **Sender**: a background service that delivers the outbox through SMTP (STARTTLS or TLS, AUTH PLAIN or LOGIN), with
  retries. It only runs when `SERVRY_SMTP_HOST` is set.

The SMTP client and the MIME parser live in `@servry/core` (`packages/core/src/mail/`), so other modules can send
mail too.

See [docs/email.md](../../docs/email.md) for the rules, the settings and how to set up a relay.
