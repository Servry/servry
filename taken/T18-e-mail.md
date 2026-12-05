# T18 — Email in and out

status: open
door: —
oplevering: Servry 1.0 · milestone workspace and channels
afhankelijk van: T01

## Goal
Create and update cases by email, and send messages and notifications. Without npm packages.

## Scope
- **Out:** an own SMTP client (STARTTLS and implicit TLS, AUTH PLAIN/LOGIN, dot-stuffing, headers according to RFC 2047, `Message-ID`). Templates per event (case created, reply, resolved).
- **In:** a webhook that receives a raw message (RFC 5322) from a mail relay, with its own token. A small MIME parser (multipart, quoted-printable, base64, utf-8 and iso-8859-1).
- **Linking to cases:** through the case number in the subject (`[CS0000123]`) or `In-Reply-To`/`References`. A new message only creates a case if the sender is a known contact (configurable).
- Storing attachments is part of T22; until then they are mentioned but not stored.
- **Security:** a maximum size, no HTML rendering (show only safe text), do not trust the sender blindly (SPF/DKIM is the relay's job; document that).

## Acceptance criteria
- Tests with a fake SMTP server and with real sample messages (several character sets, multipart, forwarded mail).
- Fuzz tests on the MIME parser.
- Documentation: setting up a relay (for example Postfix).
