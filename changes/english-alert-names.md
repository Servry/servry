---
type: changed
pr: 104
breaking: true
---
The alerts in the Helm chart's PrometheusRule (`metrics.prometheusRule.enabled`) have English names, in line with the project language: `ServryEventsAchterstand` is now `ServryEventsBacklog`, `ServryEventsOpgegeven` is now `ServryEventsDead` and `ServryServerfouten` is now `ServryServerErrors`. Expressions, labels, annotations and metric names are unchanged. If your Alertmanager routes, inhibitions or silences match on `alertname`, update them to the new names when you upgrade.
