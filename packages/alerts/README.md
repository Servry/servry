# @servry/alerts — Alarm to case

## Problem it solves

Monitoring finds a problem before a customer calls. Without a link, someone copies the alarm into a case by hand,
or nobody does. This module lets Prometheus Alertmanager and Zabbix open a case themselves, add to it while the
problem lasts, and, if you want, resolve it when the problem is gone. It needs no CMDB; that comes in Servry 2.0.

## What is in it

- **Webhooks** `POST /api/alerts/alertmanager` (the [Alertmanager webhook](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config),
  version 4) and `POST /api/alerts/zabbix` (JSON from the Zabbix media type below).
- **Alert sources** (`alert_source`, configuration): one per Alertmanager or Zabbix installation, each with its own
  token, a default account, a label or tag that names the account, an assignment group, a severity → priority
  mapping and whether a recovery resolves the case.
- **Alert links** (`alert_link`): which alert (fingerprint) opened which case, its status and when it was last seen.

## What happens with a message

Each alert has a fingerprint: Alertmanager's `fingerprint`, or the Zabbix problem event id.

| Message | Open case for this fingerprint? | Result |
|---|---|---|
| Firing | no | A new case (`category: incident`, `channel: api`), with the summary as subject and the description, labels and source link in the description |
| Firing, the same occurrence again (Alertmanager `repeat_interval`, a Zabbix escalation step) | yes | Nothing new |
| Firing again after a recovery, or with a new start time | yes | An internal note "Alert fired again" |
| Zabbix update (acknowledgement, comment) | yes | An internal note with the message |
| Resolved | yes | An internal note "Alert resolved"; with `resolve_on_recovery` the case is also resolved |
| Resolved, or a Zabbix update | no | Ignored |

When the case is resolved or closed and the problem comes back, a new case opens. Every change goes through the
record service as the system, marked in the timeline `via: alertmanager` or `via: zabbix`, and emits the usual
CloudEvents (`io.servry.case.created`, ...). The webhook answers with the result per alert:

```json
{ "source": "prometheus", "results": [{ "fingerprint": "6f0d3b4f2c1a9e87", "action": "created", "case": "..." }] }
```

**Account.** When the source names a label (Alertmanager) or tag (Zabbix) in `account_label`, its value is looked up
as an account id, then as an account `external_id` (for example the CRM id from [CRM connectors](../crm-connectors/README.md)).
Otherwise, or when nothing matches, the case goes to the source's own account.

**Priority.** The `severity` label (Alertmanager) or the Zabbix severity becomes a priority: `critical`, `disaster`
and `page` → 1; `error`, `high` and `major` → 2; `warning`, `average` and `minor` → 3; `info`, `information`,
`not classified` and `none` → 4. The source's `priority_map` overrides this, for example `{"high": "1"}`, and
`default_priority` applies to any other severity.

## Needs

Core and [Case Management](../case-management/README.md).

## Switch it on

It is on by default. In a selection: `SERVRY_MODULES=case-management,alerts`. In Helm:
`--set 'servry.modules={case-management,alerts}'`.

## Set up a source

An administrator creates the source and issues its token:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  https://servry.example.org/api/t/alert_source \
  -d '{"id":"prometheus","name":"Prometheus","kind":"alertmanager","account":"<account id>",
       "account_label":"customer","assignment_group":"<group id>","resolve_on_recovery":true}'

curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://servry.example.org/api/alert-sources/prometheus/token
```

The token is shown once; a new token replaces the previous one. A token only works for its own source and kind,
and a user's API token does not work here. Setting `active` to false refuses the source's messages (403).

### Prometheus Alertmanager

```yaml
receivers:
  - name: servry
    webhook_configs:
      - url: https://servry.example.org/api/alerts/alertmanager
        send_resolved: true
        http_config:
          authorization:
            type: Bearer
            credentials_file: /etc/alertmanager/secrets/servry-token
route:
  receiver: servry
  group_by: [alertname, instance]
```

Keep the token in a file from a Kubernetes Secret, not in the configuration. With `send_resolved: true` Servry
hears about recoveries. Servry handles up to 500 alerts per message.

### Zabbix

In **Alerts → Media types**, create a media type of type **Webhook** with these parameters:

| Name | Value |
|---|---|
| `servry_url` | `https://servry.example.org/api/alerts/zabbix` |
| `token` | the token of the source |
| `event_id` | `{EVENT.ID}` |
| `event_value` | `{EVENT.VALUE}` |
| `event_update_status` | `{EVENT.UPDATE.STATUS}` |
| `event_name` | `{EVENT.NAME}` |
| `event_severity` | `{EVENT.SEVERITY}` |
| `event_nseverity` | `{EVENT.NSEVERITY}` |
| `host_name` | `{HOST.NAME}` |
| `event_tags` | `{EVENT.TAGSJSON}` |
| `message` | `{ALERT.MESSAGE}` |
| `url` | `{$ZABBIX.URL}/tr_events.php?triggerid={TRIGGER.ID}&eventid={EVENT.ID}` |

and this script:

```javascript
var params = JSON.parse(value);
var url = params.servry_url;
var token = params.token;
delete params.servry_url;
delete params.token;
var req = new HttpRequest();
req.addHeader('Content-Type: application/json');
req.addHeader('Authorization: Bearer ' + token);
var resp = req.post(url, JSON.stringify(params));
if (req.getStatus() !== 200) {
  throw 'Servry answered ' + req.getStatus() + ': ' + resp;
}
return 'OK';
```

Then give a user this media type and add a trigger action whose operations, recovery operations and update
operations send to it. In recovery and update messages `{EVENT.ID}` is still the id of the problem, so all messages
about one problem reach the same case. The tag in `account_label` (for example `customer`) can come from the host or
the template. Only administrators of Zabbix should be able to read media types, because the token is stored there.

## Who may do what

| | Administrators | Staff | Requesters |
|---|---|---|---|
| Alert sources | everything | no | no |
| Alert links | everything | read, when they may read the case | no |

The cases themselves follow the usual case permissions.

## Check that it works

```sh
curl -X POST https://servry.example.org/api/alerts/alertmanager \
  -H "Authorization: Bearer $ALERT_TOKEN" -H 'Content-Type: application/json' \
  -d '{"version":"4","status":"firing","alerts":[{"status":"firing","fingerprint":"test-1",
       "labels":{"alertname":"ServryTest","severity":"info"},"annotations":{"summary":"Test alert"}}]}'
```

The demo data has an Alertmanager source `alerts-demo`; issue a token for it to try the webhook.

## Switch it off

Leave it out of `SERVRY_MODULES`. The webhooks disappear and the cases and links stay.

## Not yet

- Grouping several alerts into one case (each fingerprint gets its own case).
- Mapping other labels to case fields, such as the category.
