---
type: added
pr: 64
breaking: false
---
Several Servry replicas can run on PostgreSQL or MySQL. Replicas that start together migrate one at a time under a database lock. One replica at a time delivers CloudEvents and TM Forum notifications, holding a lease that another replica takes over when it stops or after 30 seconds without renewal. The Helm chart allows `replicaCount` above 1 when `database.mode` is not `sqlite`, and then uses a rolling update and a PodDisruptionBudget.
