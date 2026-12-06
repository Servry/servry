# Email

The `email` module lets customers open and answer cases by email, and emails them the service desk's replies and
resolutions. It speaks only open standards: incoming mail arrives from any mail server as a raw message
([RFC 5322](https://www.rfc-editor.org/rfc/rfc5322)), and outgoing mail leaves through any SMTP relay
([RFC 5321](https://www.rfc-editor.org/rfc/rfc5321)). Servry has its own SMTP client and MIME parser; there is no
vendor SDK or mail service API involved.

```mermaid
flowchart LR
  C[Customer] -- mail --> R[Your mail server, e.g. Postfix]
  R -- "POST /api/mail/inbound (raw message, token)" --> S[Servry]
  S -- "SMTP (STARTTLS or TLS)" --> O[Your SMTP relay] -- mail --> C
```

## What happens with incoming mail

Servry first looks for the case the message belongs to:

1. **By Message-ID.** When `In-Reply-To` or `References` names a message that Servry sent or received for a case,
   the message belongs to that case. This works even when the customer changes the subject.
2. **By case number.** Otherwise, a case number in square brackets in the subject, such as `[CS0000123]`, links it.

| Situation | Result |
|---|---|
| The case is open or resolved, and the sender is its contact or a contact of the same account | A reply (visible to the customer) on the case. A case that was waiting for the customer, or resolved, goes back to *in progress* |
| The case is open, and the sender is an active staff member | An internal note: a forged sender address must never be able to write to the customer |
| The case is open, and the sender is anyone else | Ignored |
| No open case, and the sender is a known contact | A new case for the contact's account, with channel *email*, and a confirmation mail |
| No open case, unknown sender | Ignored, or with *New cases from: anyone* a case for the inbox's account |
| An automatic message: `Auto-Submitted` (not `no`), `Precedence: bulk/list/junk/auto_reply`, an auto-reply header, a delivery report, or mail from the inbox's own address | Ignored, so no mail loop starts |
| The same message again (same `Message-ID`), for example because the relay retried | Nothing new; the answer names the existing case |

A closed or cancelled case is not reopened: a message for it opens a new case.

The note or case description holds the text of the message:

- the `text/plain` part, or the `text/html` part reduced to plain text;
- forwarded messages below it;
- without the quoted history under the reply line of Servry's own mail or under an "On … wrote:" line.

Servry never renders the HTML of an email. Attachments are listed by name, type and size, but not stored yet.

Every message, in and out, is recorded in `mail_message`, including ignored ones with the reason. Staff see the
mail of the cases they may read (`GET /api/t/mail_message?filter={"case":"<id>"}`); administrators see all of it.
The raw text of an outgoing message is a secret field and is never returned by the API.

The webhook answers with what happened:

```json
{ "action": "created", "case": "…", "message": "…" }
```

`action` is `created`, `noted`, `duplicate` or `ignored` (with a `reason`). An ignored message is still answered with
`200`: it was received correctly, so the mail server should not try again.

## Outgoing mail

| Event | Template | Sent to |
|---|---|---|
| A case is created (in the workspace, the portal, the API or by email) | `case_created` | The case's contact |
| Staff post a reply (a note of kind *Reply*, not an internal note) | `reply` | The case's contact |
| A case becomes *resolved* | `resolved` | The case's contact |

Staff who asked for it also get their [notifications](notifications.md) by email.

A case without a contact, or a contact without a valid email address, gets no mail. The customer's own replies (in
the portal or by email) are not sent back to them.

Each message:

- has the case number in its subject, so replies find their way back;
- has `In-Reply-To` and `References` set to the case's earlier mail, so mail programs show one thread;
- has `Auto-Submitted: auto-generated` ([RFC 3834](https://www.rfc-editor.org/rfc/rfc3834)), so well-behaved
  auto-responders do not answer it;
- starts with the line `##- Please type your reply above this line -##`.

Messages are sent from the inbox that the case's last incoming mail arrived at, or else from the first active inbox.

**Templates.** Without a `mail_template` for an event, Servry uses its built-in text. To change the text, add a
template (as an administrator, or with `cli.ts config import`) with `event`, `subject` and `body`. These placeholders
are filled in:

- `{{case.number}}`, `{{case.subject}}`, `{{case.status}}` and `{{case.resolution_notes}}`, and any other case field;
- `{{contact.name}}`;
- `{{note.body}}`, for replies;
- `{{inbox.name}}`.

Templates are plain text. A template that exists but is not *active* turns that message off.

**Delivery.** A change puts the rendered message in the outbox in the same database transaction. A background sender
delivers it through SMTP. With several Servry processes, one of them sends at a time (lease `email.outbox`). A
temporary failure is tried again with back-off, up to 10 times. A permanent refusal (a `5xx` reply, such as an
unknown recipient) gives up at once (status `dead`, with the server's reply in `last_error`).

## Setting up

### 1. An inbox

As an administrator, create a `mail_inbox` with:

- the address customers write to (`address`);
- the sender name for outgoing mail (`display_name`);
- who may open new cases (`create_cases`);
- for new cases, an assignment group.

Then issue its token:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://servry.example.org/api/mail-inboxes/<inbox id>/token
```

The token is shown once. Issuing a new token replaces the old one.

### 2. Outgoing mail: SMTP

| Variable | Meaning | Default |
|---|---|---|
| `SERVRY_SMTP_HOST` | The SMTP relay. Without it, Servry sends no mail and queues nothing | |
| `SERVRY_SMTP_SECURITY` | `starttls` (upgrade and refuse to go on without TLS), `tls` (TLS from the start), or `none` | `starttls` |
| `SERVRY_SMTP_PORT` | Port | 587, or 465 with `tls` |
| `SERVRY_SMTP_USER` | User for AUTH PLAIN or LOGIN | |
| `SERVRY_SMTP_PASSWORD` or `SERVRY_SMTP_PASSWORD_FILE` | Its password; prefer the file (for example a Kubernetes or Compose secret) | |
| `SERVRY_SMTP_CA_FILE` | Extra CA certificate (PEM) for a relay with an internal CA | |
| `SERVRY_SMTP_HELO` | Name in `EHLO` | the host name |

Servry checks the relay's certificate and never sends a password over a connection without TLS. For a relay that
needs no TLS and no password, such as a local Postfix that only accepts mail from the cluster, use
`SERVRY_SMTP_SECURITY=none` without `SERVRY_SMTP_USER`.

With Helm, set the variables through `servry.extraEnv`, and the password through a Secret mounted as a file.

### 3. Incoming mail: a relay that posts to Servry

Any mail server that can hand a message to a program or a webhook works. With Postfix:

**`/usr/local/bin/servry-mail-in`**, owned by root and executable. It posts the message from standard input. If
Servry cannot be reached, exit code 75 (`EX_TEMPFAIL`) makes Postfix keep the message and try again later:

```sh
#!/bin/sh
curl --fail --silent --show-error --max-time 60 \
  -H "Authorization: Bearer $(cat /etc/servry/mail-token)" \
  -H 'Content-Type: message/rfc822' \
  --data-binary @- https://servry.example.org/api/mail/inbound >/dev/null || exit 75
```

**`/etc/postfix/master.cf`**: a transport that runs it as an unprivileged user:

```text
servry    unix  -       n       n       -       -       pipe
  flags=Rq user=servry-mail argv=/usr/local/bin/servry-mail-in
```

**`/etc/postfix/transport`** (then run `postmap /etc/postfix/transport`), and in `main.cf`
`transport_maps = hash:/etc/postfix/transport`:

```text
support@servry.example.org    servry:
```

Make `/etc/servry/mail-token` readable only by `servry-mail`.

Set `message_size_limit` in `main.cf` no higher than Servry's limit (`SERVRY_MAIL_MAX_BYTES`, default 25 MiB). Servry
answers a larger message with `413`, which would only be retried.

### Sender checks are the relay's job

Servry trusts the `From` address it receives: that is how it recognises contacts. It does not check SPF, DKIM or
DMARC itself, because only the receiving mail server sees the connection and the original headers. Configure your
relay to reject mail that fails DMARC, for example with OpenDMARC or rspamd in Postfix, before it reaches Servry.

Servry limits the damage of a forged sender:

- a message only adds to a case when the sender belongs to that case's account;
- staff addresses only add internal notes;
- automatic mail is ignored.

## Limits

- At most 25 MiB per message (`SERVRY_MAIL_MAX_BYTES`), at most 200 MIME parts and 10 levels of nesting.
- A note holds at most 100,000 characters of text.
- Attachments of incoming mail are listed, not stored. Storing them as case attachments ([attachments](attachments.md))
  is a follow-up.
- Outgoing mail is plain text (UTF-8, quoted-printable). Templates cannot contain HTML.
- The raw text of a sent message is removed 30 days after sending; the record stays.
