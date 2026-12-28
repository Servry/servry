# Module: Servry ITSM (IT service management)

| | |
|---|---|
| **Status** | Planned for Servry 3.0, after Case Management, assurance and the [telecom products](../docs/12-telecom-architecture.md) |
| **ServiceNow equivalent** | IT Service Management (ITSM) |
| **Depends on** | [Servry Core](core.md); built together with it |
| **Leads to** | Servry CMDB & ITOM, Servry Assets, Servry SecOps |
| **Team** | 1 product owner, 3–4 developers, 1 designer, plus the Core team |

## In one sentence

**Open-source IT service management on Servry Core.** The module connects incidents, problems and changes to the services involved and supports Cbw (NIS2) incident reporting.

## Why this module

- ITSM is ServiceNow's core product and the gateway to the rest (CMDB, ITOM, SecOps).
- **Timing:** the Dutch Cybersecurity Act (Cbw) has applied since 15 August 2026, with reporting deadlines of 24 hours, 72 hours and one month.
- **Large, well-known audience:** organisations that use TOPdesk, GLPI, Freshservice or a ServiceNow licence that is too expensive for them.
- It forces Core to get the most important parts right (task base, SLA, CMDB, portal, AI).

## Audience

Examples are municipalities, schools and universities, healthcare organisations, housing associations, companies and MSPs that run a service desk.

| Persona | Wants |
|---|---|
| Service desk agent | Handle tickets quickly, with less manual work |
| IT manager / team lead | Control over SLAs and costs, easy changes without consultants |
| Employee (end user) | Quick help, and the ability to see the status |
| CISO / security officer | Meet the Cbw reporting obligation demonstrably |

## MVP scope (v1.0)

| # | Function | Notes |
|---|---|---|
| 1 | **Incidents and service requests** | Priority, category, assignment, states, notes, timeline (task base from Core) |
| 2 | **Problem and change management** | Link problems to incidents, change requests with risk assessment and approval (CAB), change calendar |
| 3 | **Major incident** | Separate flow with a communication plan and a status page |
| 4 | **SLAs** | From Core, with default ITSM policies |
| 5 | **Channels** | Email in and out (IMAP/Microsoft Graph), self-service portal |
| 6 | **Service catalogue** | Request forms and approvals (Flow from Core) |
| 7 | **Knowledge base and CMDB** | From Core; link tickets to CIs and articles |
| 8 | **AI v1** | Classification and routing, summaries, reply suggestions, duplicate detection. Suggestions only, with an audit trail |
| 9 | **Cbw incident module** | Mark an incident as significant; clocks for 24 hours, 72 hours and one month; templates; export for mijn.ncsc.nl; evidence timeline |
| 10 | **Migration** | Import tools for **ServiceNow** (through the Table API), **TOPdesk** and **GLPI** |
| 11 | **Installation** | Docker Compose, English and Dutch |

## Phase 2 (after v1.0)

- Teams and Slack integration
- On-call and rosters
- DevOps changes from Forgejo, GitLab and GitHub
- AI v2: handle simple requests automatically (for example a password reset through Entra ID), with approval and the ability to roll back
- Multi-tenant administration for MSPs

## Not in this project

Discovery and event management (the **CMDB & ITOM** project), hardware and software asset management (the **Assets** project), security incidents (the **SecOps** project).

## Success criteria v1.0

| Criterion | Target |
|---|---|
| Install without help | An administrator can put the module into use with the documentation |
| Migration from TOPdesk, GLPI or ServiceNow | ≤ 5 working days for ≤ 20 agents |
| AI classification accepted without correction | ≥ 70% (after tuning per installation) |
| Cbw exercise scenario within the deadlines | Every step and reporting deadline can be found on the timeline |
| Agent satisfaction | Higher than with their previous tool |
