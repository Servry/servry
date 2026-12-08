# 2. Configure

At the end of this chapter Servry has a public address with TLS, your service levels, your teams and your first
customer, and it sends email. The examples use the REST API with the administrator token from chapter 1, so you
can script them; everything can also be done in the web interface (the menu lists every table you may manage).

```bash
export SERVRY=http://127.0.0.1:4310          # later: https://servry.example.org
export TOKEN=servry_...
api() { curl -fsS -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' "$@"; }
id() { sed -n 's/^{"id":"\([^"]*\)".*/\1/p'; }   # the id of the record in an answer
```

Servry gives every record its own id; the examples keep the ids they need in shell variables. If a request fails,
drop `-f` from `curl` to see the error message.

## Settings: where they go

Servry reads its settings from environment variables. Secrets may also come from a file (`..._FILE`).

- **Compose:** add the variable to `.env` and run `docker compose up -d`. Every setting in `.env` reaches Servry.
- **Helm:** most settings have a value in the chart (such as `oidc.*`, `events.*`, `ingress.*`); others go in
  `servry.extraEnv`, with secrets from a Kubernetes Secret:

  ```yaml
  servry:
    extraEnv:
      - name: SERVRY_PUBLIC_URL
        value: https://servry.example.org
      - name: SERVRY_SMTP_PASSWORD
        valueFrom: { secretKeyRef: { name: servry-smtp, key: password } }
  ```

  Apply with `helm upgrade servry oci://ghcr.io/servry/charts/servry --version 0.1.11 -f servry-values.yaml`.

## Public address and TLS

Servry speaks plain HTTP on port 4310 and expects TLS to end in front of it.

- **Compose:** run a reverse proxy on the host. With [Caddy](https://caddyserver.com), which gets a certificate
  by itself, the whole configuration is:

  ```text
  servry.example.org {
      reverse_proxy 127.0.0.1:4310
  }
  ```

  With nginx or Apache, forward to `http://127.0.0.1:4310`, pass the `Host` header and allow request bodies up to
  25 MB (attachments and email).
- **Helm:** enable the ingress in your values file, with a certificate from cert-manager or your own Secret:

  ```yaml
  ingress:
    enabled: true
    className: nginx
    hosts:
      - host: servry.example.org
        paths: [{ path: /, pathType: Prefix }]
    tls:
      - hosts: [servry.example.org]
        secretName: servry-tls
  ```

Then tell Servry its address, so links in email and notifications point to it:

```bash
SERVRY_PUBLIC_URL=https://servry.example.org
```

Port 9464 (health checks and metrics) is for monitoring only: never publish it through the proxy or the ingress.

## Service levels (SLA policies)

An SLA policy sets the response and resolution time per priority (`1` critical to `4` low), in minutes, counted in
business hours or around the clock. Cases get the policy of their customer's contract, or the default policy.

```bash
SLA=$(api -X POST "$SERVRY/api/t/sla_policy" -d '{
  "name": "Standard", "is_default": true,
  "schedule": "business", "timezone": "Europe/Amsterdam",
  "business_start": "08:00", "business_end": "18:00", "business_days": [1,2,3,4,5],
  "targets": {
    "1": {"response": 60,  "resolution": 480},
    "2": {"response": 240, "resolution": 960},
    "3": {"response": 480, "resolution": 2880},
    "4": {"response": 960, "resolution": 4800}
  }
}' | id)
```

Use `"schedule": "24x7"` for a policy that counts every minute, and `holidays` (a list of `YYYY-MM-DD` dates) for
days off. Exactly one policy should have `"is_default": true`.

## Teams

Cases are assigned to a group, and to a person in that group. Create your groups:

```bash
GROUP=$(api -X POST "$SERVRY/api/t/group" -d '{"name": "Support", "description": "First-line support"}' | id)
```

Staff users get the role `agent` (handles cases of their groups) or `case_manager` (all cases, accounts and
contracts); `admin` may do everything. With sign-in through your identity provider (chapter 3), users can be
created and given roles and groups automatically. To add one by hand:

```bash
AGENT=$(api -X POST "$SERVRY/api/t/user" -d '{"name": "Fatima El Amrani", "email": "fatima@example.org", "kind": "staff", "roles": ["agent"]}' | id)
api -X POST "$SERVRY/api/t/group_member" -d "{\"group\": \"$GROUP\", \"user\": \"$AGENT\"}"
```

## Customers

A customer is an **account** (an organisation, optionally with a parent), with **contacts** (people) and a
**contract** that gives the account its SLA policy. Contacts that should use the portal get a user of kind
`customer`, linked through the contact's `user` field.

```bash
ACCOUNT=$(api -X POST "$SERVRY/api/t/account" -d '{"name": "Example Corp"}' | id)
api -X POST "$SERVRY/api/t/contract" -d "{\"name\": \"Support Example Corp\", \"account\": \"$ACCOUNT\", \"sla_policy\": \"$SLA\", \"start_date\": \"2026-01-01\"}"
api -X POST "$SERVRY/api/t/contact" -d "{\"name\": \"Linda Smit\", \"email\": \"linda@example.com\", \"account\": \"$ACCOUNT\"}"
```

Many organisations keep accounts and contacts in a CRM: the [CRM connectors](../../packages/crm-connectors/README.md)
keep them in step. To manage these settings as files in git, use `cli.ts config export` and `config import`
([configuration as code](../03-architecture.md#exporting-and-importing-configuration-t15)).

## Email

**Outgoing** email (case confirmations, replies, resolutions) goes through any SMTP relay:

```bash
SERVRY_SMTP_HOST=smtp.example.org
SERVRY_SMTP_SECURITY=starttls        # or tls (port 465); none only for a relay on the same host
SERVRY_SMTP_USER=servry@example.org
SERVRY_SMTP_PASSWORD=...             # or SERVRY_SMTP_PASSWORD_FILE
```

Without `SERVRY_SMTP_HOST` nothing is sent; messages wait in the outbox. **Incoming** email reaches Servry through
your mail server: create a mail inbox in Servry, give your mail server its token, and let it post each message to
`/api/mail/inbound`. The [email guide](../email.md) has the steps for Postfix and the templates.

## Attached files

People can attach files to cases. With Compose they are stored in the `servrydata` volume. In Kubernetes, and for
more than one Servry replica, use S3-compatible object storage:

```bash
SERVRY_ATTACHMENTS_S3_BUCKET=servry-attachments
SERVRY_ATTACHMENTS_S3_ENDPOINT=https://s3.example.org
SERVRY_ATTACHMENTS_S3_REGION=eu-west-1
SERVRY_ATTACHMENTS_S3_ACCESS_KEY_ID=...
SERVRY_ATTACHMENTS_S3_SECRET_ACCESS_KEY=...
```

Without either setting, Helm installations with PostgreSQL have no attachments. See [attachments](../attachments.md).

## Check

Create a case as the administrator and look at its deadlines:

```bash
api -X POST "$SERVRY/api/t/case" -d "{\"subject\": \"Printer offline\", \"account\": \"$ACCOUNT\", \"priority\": \"3\"}"
```

The answer has a `number` (`CS0000001`), the `sla_policy` of the contract (`$SLA`), and `response_due` and
`resolution_due` in business hours. Open it in the web interface at `https://servry.example.org`: the page shows the
SLA meters, and the timeline shows who created it. If you configured SMTP, check that the outbox is empty:

```bash
api "$SERVRY/api/t/mail_message?filter=%7B%22status%22%3A%22failed%22%7D"
```

Next: [3. Sign-in](3-sign-in.md).
