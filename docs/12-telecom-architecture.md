# Telecom architecture

What a telecom provider needs to run its whole business, which parts Servry builds and which existing open source it connects. This is a design. What works today is in the [README](../README.md); the order is in [decision 14](06-risks-and-decisions.md#14-order-after-10--decided-assurance-first-telecom-products-before-itsm).

The goal is that a provider knows end to end what a customer has and how it works, and recovers from more and more faults automatically. Service assurance is therefore the centre. Commerce, Fulfilment and Billing are optional products around it. A provider that keeps its own sales and billing systems can still use assurance.

The first target is a small internet provider that uses another party's fibre network.

## Principles

- **Reuse first.** Where good open source exists, Servry connects to it. Servry builds what is missing or what holds the parts together.
- **Every piece of data has one owner.** Other parts get a copy through events, never through each other's database.
- **Open standards at the edge.** Parts talk through TM Forum Open APIs and CloudEvents, so each one can be replaced.
- **Usable on their own.** Someone who only wants Billing does not have to run Commerce.
- **One permission model and one timeline** for everything built on Servry Core, also for AI agents.
- **Start small.** A provider with a few thousand customers must be able to run this.

## Overview

```mermaid
flowchart TB
  CH[Customer and channels]
  BIZ["Commerce, Fulfilment, Billing<br/>(or the provider's existing systems)"]
  NET[Network, modems, partners and monitoring]
  REG[Service register]
  HE[Service health]
  PR[Service problems and impact]
  RE[Diagnosis and recovery]
  EX[External runbook executor]
  CH -->|orders| BIZ
  BIZ -->|what the customer has| REG
  REG --> HE
  NET -->|how it behaves| HE
  HE --> PR --> RE
  PR -->|status and notices| CH
  RE -->|approved runbook| EX
  EX -->|recovery step| NET
```

Service register, service health, service problems, and diagnosis and recovery together form Servry's service assurance.

## Assurance

One view of a customer shows what they have, whether it works and what is being done about it. The same answer is available to staff, to the customer and to an AI agent, each under their own permissions.

The verdict on a service follows from all the parts it depends on. If a measurement is missing or too old, the verdict is "unknown" and never "working". On another party's network, a provider only sees what that party shares, and that limits how far the view reaches.

### From alarm to recovery

1. **Correlate.** Many alarms about one broken part become one service problem. The service register tells which alarms belong together.
2. **Impact.** The service problem shows the affected services and customers, who are informed before they have to ask.
3. **Diagnose.** Servry collects measurements, recent changes and earlier problems. A person or an AI agent proposes a cause with the evidence.
4. **Recover.** Only tested runbooks run. An AI model can choose a runbook, but never supplies a network command of its own. Servry decides whether it may run; an external tool executes it.
5. **Check.** A problem closes when measurements show that the service works again, or when a person states why.

### Autonomy in steps

Autonomy grows per scenario, not for the whole network at once. The comparison with the TM Forum levels for autonomous networks (0 to 5) is our own estimate.

| Step | What Servry does | What a person does | TM Forum level, roughly |
|---|---|---|---|
| See | Measure, correlate and show impact | Find the cause and solve it | 1 |
| Advise | Propose a cause and a runbook | Choose and execute | 2 |
| Execute after approval | Run the runbook and check the result | Approve | 2 to 3 |
| Self-heal | Recover within the limits and report | Review afterwards and set the limits | 3 to 4 |

An administrator can raise a scenario one step after it has proven itself. Servry lowers it automatically when results drop.

**Fixed limits:** a maximum number of customers per action, no action during a freeze or on stale data, always a way back, every step in the timeline, and one emergency stop.

### First scenarios for an internet provider

| Scenario | Signal | Possible action | Highest step in 2.0 |
|---|---|---|---|
| Modem does not respond, line works | Modem does not report, line status is good | Restart the modem | Self-heal |
| Session hangs | Signed in without traffic | Disconnect the session | Self-heal |
| Modem has a wrong setting | Differs from the intended setting | Restore the setting | Execute after approval |
| Outage at the network partner | Several customers in one area fail | Report it to the partner | Execute after approval |
| Internet uplink fills up | Usage rises over weeks | Propose an expansion | Advise |

The first three have a task in the [backlog](../tasks/T54-first-recovery-scenarios.md); the other two follow later.

## Building blocks and existing open source

**Servry**: part of Servry, now or later. **Build**: a new part of Commerce, Fulfilment or Billing. **Connect**: existing open source runs next to it, behind a standard interface. **Buy**: a service from a certified party or a network owner.

The products named are examples, not dependencies. Licences were read from the projects' repositories or sites on 24 and 28 December 2026, except FreeSWITCH, which is from general knowledge; the products themselves have not been tested yet. "None found" means that this survey found nothing suitable. No code is copied without a licence check.

### Customer and channels

| Building block | What it does | Existing open source | Approach |
|---|---|---|---|
| Customer data | One customer, person or organisation, with addresses, roles and consent | EspoCRM, SuiteCRM (AGPLv3) | Servry, separated from cases (T40) |
| Marketing and leads | Campaigns, leads and opportunities | Mautic (GPLv3), Frappe CRM (AGPLv3) | Connect |
| Shop and self-service | Order, and see usage, invoices and outages | Saleor (BSD-3), Medusa (MIT, partly enterprise) | Build on the Servry portal |
| Customer contact and knowledge | Questions, complaints and answers | Zammad (AGPLv3), Chatwoot (MIT, partly enterprise) | Servry |
| Contact centre telephony | Queue and transfer calls | Asterisk (GPLv2) | Connect |

### Commerce

| Building block | What it does | Existing open source | Approach |
|---|---|---|---|
| Product catalogue | Subscriptions, bundles, prices and terms | OpenSlice (Apache 2.0), FIWARE Business API Ecosystem (AGPLv3) | Build |
| Address check | Which network and speed an address can get | Nominatim (GPLv3) for addresses; none found for networks | Build, with an adapter per network partner |
| Quote and order | From basket to valid order | FIWARE Business API Ecosystem | Build |
| Contract and signature | Terms, duration and signature | DocuSeal, Documenso (AGPLv3) | Contract in Servry, connect signing |
| Product inventory | What a customer bought, since when and at what price | Opencell (AGPLv3) | Build |

### Fulfilment

| Building block | What it does | Existing open source | Approach |
|---|---|---|---|
| Order orchestration | Split an order into steps, wait, retry and undo | Flowable, Operaton (Apache 2.0), Temporal (MIT) | Build with fixed steps; a workflow engine can drive it from outside |
| Service order | From sold product to technical service | OpenSlice | Build; connect OpenSlice for an own network |
| Switching and number porting | Move a connection or number between providers | SDKs of COIN for the Netherlands | Build, as a national connector |
| Numbers and SIM cards | Stock, reservation and status | None found | Build |
| Activation | Switch a service on and off in the network | Ansible (GPLv3) | Build, with an adapter per network |
| Appointment and engineer | Planning, route and work order | VROOM (BSD-2) for routes | Servry, Field module |

### Billing

| Building block | What it does | Existing open source | Approach |
|---|---|---|---|
| Usage collection | Collect and clean call and data records | pmacct (GPLv2), CGRateS (AGPLv3) | Connect |
| Rating and balance | Price usage, track bundles and prepaid | CGRateS (AGPLv3), SigScale OCS (Apache 2.0) | Connect, outside Core |
| Invoicing | Subscriptions, proration and invoices | Kill Bill (Apache 2.0), Lago (AGPLv3), Opencell | Trial with Kill Bill first |
| Payment | Direct debit and online payment | Hyperswitch (Apache 2.0) | Buy the payment service, build the connector |
| Dunning | Remind, arrange and restrict the service | Kill Bill | Build |
| E-invoice | EN 16931 invoices through Peppol | phase4 (Apache 2.0) | Connect |
| Partner settlement | Check purchases from networks and settle with other providers | CGRateS for rates | Build, last phase |

### Assurance

| Building block | What it does | Existing open source | Approach |
|---|---|---|---|
| Service register and topology | Which customer has which service and what it depends on | NetBox, Nautobot (Apache 2.0) | Servry (T39, T41); NetBox as a source for network data |
| Network discovery | Compare the real state with the register | SuzieQ (Apache 2.0), LibreNMS (GPLv3) | Connect |
| Measurement | Get data from devices and systems | Telegraf (MIT), gNMIc, OpenTelemetry Collector (Apache 2.0) | Connect |
| Metric storage and alerting | Time series and thresholds | Prometheus, VictoriaMetrics (Apache 2.0), Zabbix, OpenNMS (AGPLv3) | Connect; time series stay outside the Servry database |
| Logs and traffic | Search logs and see traffic flows | OpenSearch (Apache 2.0), Akvorado (AGPLv3) | Connect |
| Active tests | Measure what a customer notices | LibreSpeed (LGPLv3), OpenWISP Monitoring (GPLv3) | Connect |
| Modem management | Read, configure and restart modems | GenieACS (AGPLv3) for TR-069, OB-USP-Agent (BSD-3) for TR-369 | Connect |
| Service health | A verdict per service and customer, with the reason | None found | Servry (T45) |
| Alarm correlation | From many alarms to one problem | Keep (MIT, partly enterprise), OpenNMS | Servry (T47), because it needs the service register |
| Anomaly detection | See odd behaviour before a threshold | OpenSearch Anomaly Detection (Apache 2.0) | Connect, after 2.0 |
| Service problem and impact | Find and inform affected customers | None found | Servry (T48, T49) |
| Diagnosis | Collect evidence and propose a cause | HolmesGPT (Apache 2.0) | Any agent through MCP (T53) |
| Runbook execution | Tested recovery steps on network and modems | Ansible Rulebook, StackStorm, Rundeck (Apache 2.0) | Connect (T51); Servry decides, the tool executes |
| Autonomy and limits | What may run without approval, per scenario | None found | Servry (T52, T55) |
| Change verification | Work out what a network change does | Batfish (Apache 2.0) | Connect, for an own network |
| Intent-based control | State a goal and have it kept | Nephio, OpenSlice (Apache 2.0) | Connect, for an own network |

### Network and partners

| Building block | What it does | Existing open source | Approach |
|---|---|---|---|
| Internet sign-in | Admit and limit a customer's connection | FreeRADIUS, accel-ppp (GPLv2) | Connect |
| Addresses and DNS | Hand out IP addresses and resolve names | Kea (MPL 2.0), PowerDNS (GPLv2) | Connect |
| Routing | Traffic between networks | FRRouting (GPLv2), VyOS | Connect |
| Fixed telephony | Calls over the internet and business telephony | Kamailio, Asterisk (GPLv2), FreeSWITCH (MPL), rtpengine (GPLv3) | Connect |
| Mobile core | Subscribers and data on an own mobile core | Open5GS (AGPLv3), free5GC (Apache 2.0), Osmocom (AGPLv3) | Connect, only with an own core |
| eSIM | Deliver a SIM profile safely to a device | osmo-smdpp (GPLv2), meant by its makers for lab and research | Buy |
| Fibre and radio | The physical connection | Not applicable | Buy from network owners |

### Business operations and foundation

| Building block | What it does | Existing open source | Approach |
|---|---|---|---|
| Accounting, purchasing and stock | Ledger, suppliers, modems and SIM cards | ERPNext (GPLv3) | Connect |
| Staff | Employment, leave and expenses | Frappe HR (GPLv3) | Connect |
| Projects and roll-out | Roll-out per area or customer | OpenProject (GPLv3) | Connect |
| Internal IT | Incident, change and request | GLPI (GPLv3) | Servry 3.0 |
| Reporting | Revenue, churn, lead time and network use | ClickHouse, Superset (Apache 2.0), Grafana (AGPLv3) | Connect |
| Legal duties | Subscriber data, lawful interception and incident reporting | OpenLI (GPLv3) for interception | Build data delivery and reporting; leave interception to a specialist |
| Security monitoring | See attacks and vulnerabilities | Wazuh (GPLv2 and AGPLv3) | Connect |
| Sign-in | One login for staff and a separate realm for customers | Keycloak (Apache 2.0) | Connect |
| Events and secrets | Messages between parts, and keys | Strimzi with Kafka (Apache 2.0), OpenBao (MPL 2.0) | Connect, for larger installations |

## Data ownership

| Data | Owner | TM Forum Open API |
|---|---|---|
| Customer, contact, consent | Servry, customer data | TMF632, TMF629, TMF644 |
| Offer and price | Commerce | TMF620 |
| Availability at an address | Commerce | TMF679, TMF645 |
| Order | Commerce | TMF622 |
| Purchased product | Commerce, or the provider's own system | TMF637 |
| Order execution | Fulfilment | TMF641, TMF640 |
| Number and SIM card | Fulfilment | TMF639 |
| Delivered service and resource | Servry, service register | TMF638, TMF639 |
| Alarm, service problem, service quality | Servry, assurance | TMF642, TMF656, TMF657 |
| Performance and service tests | Monitoring systems | TMF628, TMF653 |
| Usage and balance | Rating engine | TMF635, TMF654 |
| Invoice and amount due | Billing | TMF678, TMF666, TMF676 |
| Case | Servry, Case Management | TMF621 |

Changes reach other parts as CloudEvents with a unique key. A part that was down catches up. A duplicate message must never lead to a duplicate order or invoice.

## Repositories

| Repository | Content | When |
|---|---|---|
| `Servry/servry` | Core, customer data, customer contact, service register, assurance, ITSM, Field | Exists |
| `Servry/telecom` | Commerce, Fulfilment, Billing, national connectors and an example installation | Created when phase 3 starts |

Commerce, Fulfilment and Billing are modules on Servry Core. Between the products only the APIs and events above apply, also when they run in one installation. Rating handles many small transactions that need an answer within milliseconds; Core is not made for that, so a separate engine does it.

## Phases

One phase at a time, without dates.

| Phase | What it adds | Done when |
|---|---|---|
| 0. Foundation | Servry 1.0, customer data as a module, service register with impact (T39 to T41) | A customer has a service in the register, with the parts underneath |
| 1. See and understand | Import, service health, alarm correlation, affected customers, notices (T42 to T50) | A simulated line outage gives one problem, the right customers and a notice, without manual work |
| 2. Advise and recover | Diagnosis, runbooks, approval, limits, first scenarios (T31, T51 to T55) | A hanging session is found, recovered and checked, and the emergency stop blocks it at once |
| 3. Sell and deliver | Catalogue, address check, order, orchestration, switching, activation | A test customer orders online and the connection comes up, with staff as a safety net |
| 4. Bill | Subscription, invoice, direct debit, dunning, export to accounting, legal duties for internet | Three billing months with test customers match the accounts to the cent |
| 5. Mobile and telephony | Usage, rating engine, SIM cards, number porting, fixed telephony | A test customer calls, sees the usage and gets a correct invoice |
| 6. Own network | Engineers, network automation, partner settlement, own mobile core | A network owner can deliver to other providers and settle with them |

Phases 1 and 2 are the assurance part of [Servry 2.0](09-target-architecture-and-releases.md#servry-20--assurance-and-automation). Tasks for phase 3 and later are written when they come closer.

## Risks

- **Too broad.** This is the largest risk. Hence one target, one phase at a time, and reuse where possible.
- **Automatic recovery can make an outage bigger.** Hence tested runbooks, limits, a check afterwards and an emergency stop.
- **A wrong register gives a wrong verdict.** Servry shows how old data is and does not act on stale data.
- **Measurements about a customer are personal data.** Keep them as short as possible and never look at the content of traffic.
- **Legal duties.** A provider stays responsible for duties such as registration, incident reporting and lawful interception. These differ per country and need legal review before the first paying customer.
- **Access to partners.** Network owners and porting organisations may only open their interfaces to a contract party. Until then, tests run against simulated interfaces.
- **Money needs stricter control.** Billing gets immutable entries, a monthly reconciliation and a trial run before each invoice run.
