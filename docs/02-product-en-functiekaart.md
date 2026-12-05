# 02 – Product and feature map

## Vision

> **Open-source service management on one platform, for everyone.**
> One platform, one data model, one CMDB and one workflow engine, with all workflows as apps on top. Self-hosted or hosted in the EU. No closed enterprise edition. The breadth of ServiceNow is the reference for what such a platform covers.

<a id="ontwerpregels"></a>

## Design rules

These rules follow from [what Servry is](../README.md#what-servry-is) and apply to every module.

1. **One platform, one data model.** Every module is an app on the same core. Every work item (incident, change, HR case, customer case, work order, security incident) shares one task base: SLAs, assignment, approvals and timeline. That is also the secret behind ServiceNow's strength.
2. **Integrate where good open source exists, build where the gap is.** Monitoring, scanners and identity management deliver data; Servry owns the workflow, the record and the CMDB. **Cloud native first:** where Servry integrates, it supports the CNCF way by default ([08](08-cloud-native-koppelingen.md)).
3. **Upgrade-safe customisation and configuration in git.**
4. **Open standards for exchange:** BPMN 2.0/DMN, OpenAPI, CloudEvents, OIDC/SAML/SCIM, OpenTelemetry, Prometheus metrics, CycloneDX/SPDX, OSCAL, MCP.
5. **AI everywhere, but open and verifiable.**
6. **100% open source**, including the dependencies. Only licences approved by the OSI.

## Who uses which functions?

| Workspace | Example |
|---|---|
| Service desk and customer service | A contact reports a case. The agent sees the contract and the agreed response time. |
| IT operations and field service | An administrator follows which service an outage affects. A technician sees the work order for the location concerned. |
| Security and risk management | A team records how an incident was handled and checks the reporting deadline. |

The map below shows the breadth of the design. The [releases](09-doelarchitectuur-en-opleveringen.md) determine when functions become available in Servry.

<a id="functiekaart-servicenow--servry"></a>

## Feature map: ServiceNow → Servry

**Approach:**
- **Build**: an own app on the Servry platform.
- **Reuse**: take over and extend an existing open-source app on the same framework. This depends on the [platform choice](03-architectuur.md#platform-choice-frappe-or-own-core).
  > **Note (2 December 2026):** the choice is an own core. Where "Reuse" with a Frappe app appears below, it now means: build on the Servry core ourselves, with that app as an example and as an import source. Core (data model, permissions, scripts) is already built; see [Run Servry](../README.md#run-servry).
- **Integrate**: an existing open-source project provides the engine or the data; Servry provides workflow, record and interface.

*Licences are filled in to the best of our knowledge and are checked per component in wave 0. Licences can change, as Zabbix and HashiCorp showed.*

### A. Platform: the foundation under everything

| ServiceNow | Servry module | Approach | Open-source building blocks (licence) | Wave |
|---|---|---|---|---|
| Data model, tables, forms, lists | Core | Reuse + build | Frappe Framework (MIT): DocTypes, forms, lists | 1 |
| Roles and access rules (ACLs) | Core | Reuse + extend to field and record level | Frappe permission model | 1 |
| Business rules, scripting | Core | Reuse | Server and client scripts in Frappe (Python/JS) | 1 |
| Scoped apps, app store | Core | Reuse | Frappe apps + bench | 1 |
| Update sets | Core: **configuration as code** | Build (improvement) | Frappe fixtures and export as a basis | 1 |
| Flow Designer, Process Automation, decision tables | Flow | Build + integrate | Frappe Workflow; BPMN engine: SpiffWorkflow (LGPL) or Flowable (Apache 2.0) | 1–2 |
| Integration Hub, spokes | Connect | Build + integrate | Evaluate the Activepieces core (MIT) as a connector library | 2 |
| MID Server | Connect: **Bridge** (on-premises agent) | Build | Lightweight agent, outgoing connections only | 2 |
| REST/Table API, webhooks | Core | Reuse | Automatic REST API per DocType | 1 |
| SLA engine, assignment rules, notifications | Core | Build | — | 1 |
| Service Portal, Employee Center, UI Builder | Portal | Build | Frappe UI (Vue), Frappe Builder (AGPL) | 1–2 |
| Knowledge management | Knowledge | Reuse + extend | Knowledge base of Frappe Helpdesk (AGPL) | 1 |
| Reporting, Performance Analytics | Insight | Integrate | Frappe Insights (AGPL) or Apache Superset (Apache 2.0) | 1–2 |
| RaptorDB (operational + analytical) | Insight | Integrate | ClickHouse (Apache 2.0) or DuckDB (MIT) as the analytical layer | 3 |
| Workflow Data Fabric (external data without copying) | Connect | Build + integrate | Evaluate Trino (Apache 2.0) for federated queries | 4 |
| Virtual Agent, Otto (Now Assist + Moveworks), AI agents | AI | Build | Open models through vLLM (Apache 2.0); EU providers; MCP | 1–3 |
| AI Control Tower | AI: governance | Build | Audit timeline from day one; register of agents and permissions | 1–2 |
| Action Fabric / MCP server | AI | Build | Model Context Protocol (open specification) | 2 |
| App Engine, App Engine Studio (low-code) | Studio | Reuse + build | Frappe's DocType builder, Frappe Builder | 2 |
| RPA Hub | Studio | Integrate | Robot Framework (Apache 2.0) | 4 |
| Process Mining | Insight | Integrate | PM4Py (licence to be checked) | 4 |
| Mobile apps | Mobile | Build | A PWA first, then a native app if needed | 2–3 |

### B. CMDB and assets

| ServiceNow | Servry module | Approach | Open-source building blocks (licence) | Wave |
|---|---|---|---|---|
| CMDB, CSDM, identification and reconciliation | CMDB | Build | Open service model (see [architecture](03-architectuur.md#core-of-the-data-model)); NetBox (Apache 2.0) as a source for network and data centre | 1 |
| Hardware Asset Management | Assets | Reuse + build | ERPNext Assets (GPLv3) | 2 |
| Software Asset Management | Assets | Build | SBOMs through CycloneDX and SPDX | 2 |
| Enterprise Asset Management (maintenance) | Assets | Reuse | ERPNext maintenance module (GPLv3) | 3 |

### C. IT workflows

| ServiceNow | Servry module | Approach | Open-source building blocks (licence) | Wave |
|---|---|---|---|---|
| ITSM: incident, problem, change, request, catalogue, major incident | ITSM | Build, with Helpdesk as the starting point | Frappe Helpdesk (AGPL) | 1 |
| On-call and rosters | ITSM | Build | — | 2 |
| DevOps Change Velocity | ITSM | Integrate | Forgejo, GitLab, GitHub through webhooks | 2 |
| Discovery | Discovery | Integrate + build | osquery (Apache 2.0/GPLv2), GLPI Agent (GPLv2), cloud provider APIs, SNMP | 2 |
| Service Mapping | Discovery | Build | OpenTelemetry traces (Apache 2.0) as a source | 3 |
| Event Management / AIOps | Events | Integrate + build | Prometheus Alertmanager (Apache 2.0), Zabbix (AGPLv3), OpenTelemetry | 2 |
| Cloud provisioning, orchestration | Orchestrate | Integrate | OpenTofu (MPL 2.0), Ansible (GPLv3) | 3 |
| SPM/PPM: demand, project, portfolio, resources | Portfolio | Reuse or integrate | ERPNext Projects (GPLv3) or OpenProject (GPLv3) | 3 |

### D. Security and risk

| ServiceNow | Servry module | Approach | Open-source building blocks (licence) | Wave |
|---|---|---|---|---|
| — (no Dutch standard) | **Cbw/NIS2 incident reporting** | Build | Clocks for 24 hours, 72 hours and one month; export for mijn.ncsc.nl | 1 |
| Security Incident Response | SecOps | Build + integrate | Wazuh (GPLv2) as a source, MISP (AGPLv3) | 3 |
| Vulnerability Response | SecOps | Integrate | DefectDojo (BSD-3); scanners through import | 3 |
| Threat Intelligence | SecOps | Integrate | OpenCTI (Apache 2.0), MISP | 3 |
| Exposure management (Armis) | SecOps | Build | Combination of Discovery, CMDB and vulnerabilities | 4 |
| Identity security (Veza), identity governance | Identity | Integrate | Keycloak (Apache 2.0), midPoint (Apache 2.0, to be checked) | 4 |
| IRM/GRC: policy, compliance, risk, audit | GRC | Build + integrate | OSCAL (NIST, public domain) as the content format; CISO Assistant (AGPL core) as a partner or source | 3 |
| Third-party risk | GRC | Build | — | 3 |
| BCM, operational resilience (DORA) | GRC | Build | — | 3 |
| Privacy management (GDPR) | GRC | Build | — | 3 |
| ESG | ESG | Build | — | 4 |

### E. Employees

| ServiceNow | Servry module | Approach | Open-source building blocks (licence) | Wave |
|---|---|---|---|---|
| HR Service Delivery: HR cases, onboarding and offboarding, documents | HR | Reuse + build | Frappe HR (GPLv3) | 2 |
| Employee Center (one portal for everything) | Portal | Build | — | 2 |
| Workplace Service Delivery: rooms, desks, visitors, facilities | Workplace | Build | — | 3 |
| Legal Service Delivery: requests, matters, contracts | Legal | Build + integrate | Docassemble (MIT) for document generation | 4 |

### F. Customers and field service

| ServiceNow | Servry module | Approach | Open-source building blocks (licence) | Wave |
|---|---|---|---|---|
| CSM: cases, accounts, contacts, omnichannel, customer portal | CSM | Reuse | Frappe Helpdesk (AGPL), Frappe CRM (AGPL), Chatwoot core (MIT) | 3 |
| Field Service Management: work orders, scheduling, dispatch, mobile | Field | Build + integrate | VROOM (BSD-2) for route optimisation, OR-Tools (Apache 2.0) for scheduling, OpenStreetMap | 3 |
| Sales & Order Management, CPQ | Sales | Reuse | Frappe CRM, ERPNext Selling (GPLv3) | 4 |
| Industry solutions (government, healthcare, telecom, finance) | Industry packages | Build with partners | — | 4 |

### G. Finance and procurement

| ServiceNow | Servry module | Approach | Open-source building blocks (licence) | Wave |
|---|---|---|---|---|
| Procurement, source-to-pay, accounts payable, suppliers | Procurement | Reuse | ERPNext Buying and Accounts (GPLv3) | 4 |

## Coverage per wave (number of functions in the map)

| Wave | Newly available | Cumulative | Summary |
|---|---|---|---|
| 1 | Platform core, ITSM, CMDB, knowledge, reporting v1, AI v1, Cbw | ~30% | Usable as a complete ITSM platform |
| 2 | Discovery, events, assets, HR + Employee Center, Connect + Bridge, Studio, MCP, mobile | ~60% | IT operations and employee services |
| 3 | SecOps, GRC, CSM, field service, portfolio, workplace, service mapping, analytics | ~85% | Most of what people actually use in ServiceNow |
| 4 | Exposure, identity, legal, ESG, sales/CPQ, procurement, industry packages, data fabric, RPA, process mining | ~100% | Full breadth |

*The percentages are rough counts of the rows in this map, not weighted by use. The 80/20 rule applies per module: first the functions that are used most (to be checked against use cases and feedback on pre-releases).*

<a id="wat-servry-beter-wil-doen-dan-servicenow"></a>

## What Servry aims to do better than ServiceNow

| Pain point with ServiceNow | Servry |
|---|---|
| Every module and AI function is a separate purchase | All modules and integrations can be used under the same open licence |
| Update sets are error-prone | Configuration as code in git, with review and CI |
| Upgrades break customisation ("skipped records") | Strict separation between core and customisation, plus automatic upgrade tests |
| Dependence on one vendor and its partners | Self-hosting, moving to another partner or forking is always possible |
| Data in an American SaaS | Own environment or EU cloud |
| AI as a black box with consumption credits | Own or local model, every AI action can be checked |
| Dutch legislation has to be set up yourself | Cbw, BIO, GDPR and DORA included by default (through OSCAL content) |
