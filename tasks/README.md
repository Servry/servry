# Task list

Everything that needs to be built for [Servry 1.0](../docs/09-target-architecture-and-releases.md#servry-10--service-desk), as separate tasks. Read [AGENTS.md](../AGENTS.md) first: it explains how to pick up, claim and deliver a task.

## Order

1. **Can start now, in parallel:** T01, T02, T03 and T26. T02 and T03 only touch their own folder, so they can run in parallel with T01.
2. **After T01:** T08, T12, T13, T15, T17, T18, T21, T22, T23, T24. After T01, T02 and T03: T04.
3. **Then:** T05, T06 and T07 (after T04); T09, T10 and T11 (after T08); T14 (after T12); T16 (after T07); T19 (after T17); T20 (after T18); T25 (after T10 and T18).
4. **Release and upgrades:** T28 can start now. T29 after T01; T05 also waits for T29.
5. **Last:** T27.
6. **Service model** (see [docs/11](../docs/11-service-model.md)): T38 for 1.0, so the CMDB's names are fixed; T39 builds the CMDB in 2.0, after T38 and T40.
7. **AI-native organisations** (see [docs/09](../docs/09-target-architecture-and-releases.md#servry-in-an-ai-native-organisation)): T30 for 1.0, after T24. Then, for 1.x: T31, T32 and T33 (after T30). T34 belongs to the AI layer of Servry 2.0.
8. **Assurance** (see [docs/12](../docs/12-telecom-architecture.md)), after 1.0 and one task at a time. Foundation: T40, T39, T41. See and understand: T42 to T50. Advise and recover: T31, then T51 to T55.

```mermaid
flowchart LR
  T01 --> T04
  T02 --> T04
  T03 --> T04
  T04 --> T05 & T06 & T07
  T01 --> T29 --> T05
  T07 --> T16
  T01 --> T08 --> T09 & T10 & T11
  T01 --> T12 --> T14
  T01 --> T13 & T15 & T21 & T22 & T23 & T24
  T01 --> T17 --> T19
  T01 --> T18 --> T20
  T10 --> T25
  T18 --> T25
  T05 & T06 & T07 & T12 & T16 --> T27
  T24 --> T30 --> T31 & T32 & T33
  T21 & T24 --> T34
  T38 & T40 --> T39 --> T41 --> T42 --> T44
  T39 --> T43
  T41 & T44 --> T45 --> T46
  T41 & T44 --> T47 --> T48 --> T49
  T46 & T49 --> T50
  T31 & T50 --> T51 --> T52 --> T54 --> T55
  T31 & T48 --> T53
```

## Overview

The status in this table is a snapshot; the status in the task file itself is what counts.

| Task | Title | Milestone | Depends on | Status |
|---|---|---|---|---|
| [T01](T01-async-storage-layer.md) | Asynchronous storage layer with dialects | milestone production-ready | — | done |
| [T02](T02-postgres-client.md) | PostgreSQL client (own implementation of the protocol) | milestone production-ready | — (can run in parallel with T01) | done |
| [T03](T03-mysql-client.md) | MySQL client (own implementation of the protocol) | milestone production-ready | — (can run in parallel with T01 and T02) | done |
| [T04](T04-dialects-and-test-matrix.md) | PostgreSQL and MySQL dialects, and the same tests against every database | milestone production-ready | T01, T02, T03 | done |
| [T05](T05-multiple-replicas.md) | Multiple replicas: locking for the outbox and migrations | milestone production-ready | T04, T29 | done |
| [T06](T06-servry-setup.md) | `servry setup`: database choice with a short setup | milestone production-ready | T04 | done |
| [T07](T07-compose-and-helm-variants.md) | Compose and Helm: simple variant and connector variant | milestone production-ready | T04 | done |
| [T08](T08-tmf621-trouble-ticket.md) | TMF621 Trouble Ticket on cases | milestone TM Forum edge | T01 | done |
| [T09](T09-tmf632-629-651.md) | TMF632 Party, TMF629 Customer and TMF651 Agreement | milestone TM Forum edge | T08 | done |
| [T10](T10-tmf688-hub-notifications.md) | TMF688 and `/hub`: subscriptions and notifications | milestone TM Forum edge | T08 | done |
| [T11](T11-oda-component.md) | ODA component manifest in the Helm chart | milestone TM Forum edge | T08 | done |
| [T12](T12-oidc-sign-in.md) | Sign-in through OIDC (Keycloak, Dex, Entra) | milestone production-ready | T01 | done |
| [T13](T13-scim.md) | SCIM 2.0 for users and groups | milestone production-ready | T01 | done |
| [T14](T14-tmf669-672.md) | TMF669 Party Role and TMF672 User Roles and Permissions | milestone production-ready | T12 | done |
| [T15](T15-configuration-as-code.md) | Configuration as code: export and import | milestone production-ready | T01 | done |
| [T16](T16-backup-and-restore.md) | Backup and restore | milestone production-ready | T07 | done |
| [T17](T17-task-index-and-queues.md) | Queues and "my work" across modules | milestone workspace and channels | T01 | done |
| [T18](T18-email.md) | Email in and out | milestone workspace and channels | T01 | done |
| [T19](T19-requester-portal.md) | Portal for requesters | milestone workspace and channels | T17 | done |
| [T20](T20-notifications.md) | Notifications | milestone workspace and channels | T18 | done |
| [T21](T21-knowledge-base.md) | Knowledge base | milestone workspace and channels | T01 | done |
| [T22](T22-attachments.md) | Attachments in object storage | milestone workspace and channels | T01 | done |
| [T23](T23-alert-to-case.md) | Alarm to case (Alertmanager and Zabbix) | milestone workspace and channels | T01 | done |
| [T24](T24-mcp-server.md) | MCP server for AI agents | milestone workspace and channels | T01 | done |
| [T25](T25-tmf681-683-623.md) | TMF681 Communication, TMF683 Party Interaction and TMF623 SLA | milestone workspace and channels | T10, T18 | done |
| [T26](T26-docs-open-source.md) | Rewrite the documentation as "open source for everyone" | Ongoing | — (can start now) | done |
| [T28](T28-release-pipeline.md) | Release pipeline: versioning, changelog and signed artifacts | before milestone TM Forum edge | — (can start now) | done |
| [T29](T29-migration-registry.md) | Migration registry, downgrade protection and upgrade test | milestone production-ready | T01 | done |
| [T27](T27-documentation-1.0.md) | Documentation for Servry 1.0: install, operate, upgrade | last step | T05, T06, T07, T12, T16 | done |
| [T30](T30-agent-identity.md) | Agents as their own kind of user | milestone workspace and channels | T24 | done |
| [T31](T31-propose-and-confirm.md) | Propose and confirm: a person approves an agent's change | Servry 1.x | T30 | open |
| [T32](T32-a2a-agent-card.md) | A2A: agents pick up work from queues | Servry 1.x | T30 | open |
| [T33](T33-agent-observability-and-limits.md) | Agent observability and limits | Servry 1.x | T30 | open |
| [T34](T34-knowledge-as-mcp-resources.md) | Knowledge and resolved cases as MCP resources | Servry 2.0 | T21, T24 | open |
| [T35](T35-consumer-customers.md) | Consumers as customers: a case without an account | milestone workspace and channels | T19 | done |
| [T36](T36-reference-lookup.md) | Search fields for references, with search in the CRM | milestone workspace and channels | T35 | done |
| [T37](T37-demo-scenarios.md) | Demo data scenarios for an installation | milestone workspace and channels | T35 | done |
| [T38](T38-service-model-contract.md) | Fix the service model contract before 1.0 | milestone workspace and channels | — | done |
| [T39](T39-cmdb-core.md) | CMDB and service model in Core | Servry 2.0 | T38, T40 | open |
| [T40](T40-customer-module.md) | Customer data as its own module | Servry 2.0 | — | in-progress |
| [T41](T41-service-relations-and-impact.md) | Relations and impact analysis | Servry 2.0 | T39 | open |
| [T42](T42-simulated-provider.md) | Simulated provider for tests and demos | Servry 2.0 | T41 | open |
| [T43](T43-service-import.md) | Import customers and services | Servry 2.0 | T39 | open |
| [T44](T44-measurement-sources.md) | Connect measurement sources | Servry 2.0 | T42 | open |
| [T45](T45-service-health.md) | Service health per customer service | Servry 2.0 | T41, T44 | open |
| [T46](T46-customer-service-view.md) | What a customer has and whether it works | Servry 2.0 | T45 | open |
| [T47](T47-alarm-correlation.md) | Alarm correlation | Servry 2.0 | T41, T44 | open |
| [T48](T48-service-problems.md) | Service problems and affected customers | Servry 2.0 | T47 | open |
| [T49](T49-customer-notices-and-maintenance.md) | Customer notices and planned maintenance | Servry 2.0 | T48 | open |
| [T50](T50-assurance-end-to-end-test.md) | Assurance end-to-end test | Servry 2.0 | T46, T49 | open |
| [T51](T51-runbooks.md) | Runbooks and the first executor | Servry 2.0 | T31, T50 | open |
| [T52](T52-limits-and-emergency-stop.md) | Limits and emergency stop | Servry 2.0 | T51 | open |
| [T53](T53-diagnosis-with-evidence.md) | Diagnosis with evidence | Servry 2.0 | T31, T48 | open |
| [T54](T54-first-recovery-scenarios.md) | First three recovery scenarios | Servry 2.0 | T52 | open |
| [T55](T55-earned-autonomy.md) | Earned autonomy per scenario | Servry 2.0 | T54 | open |

## Adding a new task

Copy the structure of an existing task: a header with `status`, `owner`, `release` and `depends on`, then **Goal**, **Scope**, **Acceptance criteria** and optionally **Not in scope**. New tasks are proposed in a pull request; the project owner decides.

Status values: `open` → `in-progress` → `review` → `done`, or `blocked` when work cannot continue.
