# 01 – Feasibility

*As of 2 December 2026*

## Assessment

**The full breadth of ServiceNow as open source is feasible as a multi-year series of modules, not as one project.** Three things make it possible:

1. Building modules on Servry's own metadata-driven core
2. Integrating existing open-source engines instead of building everything ourselves
3. Testing and documenting an independently usable version per module

The core and the first module are available to try. The step to a complete service desk also needs migration tooling, security testing, an administration guide and maintenance of integrations. The [target architecture](09-doelarchitectuur-en-opleveringen.md) describes per release what must work on its own.

## Existing systems

| System | Relevance for Servry |
|---|---|
| ServiceNow and BMC Helix | Examples of workflows that span IT, HR and security. A migration must keep the relations between records. |
| TOPdesk, Freshservice and Jira Service Management | Reference for the daily workspace of a service desk, including assignment, SLAs and the visibility of a request for the requester. |
| GLPI and iTop | Self-hostable ITSM systems with configuration and asset data. Existing installations are relevant migration sources. |
| Zammad, Znuny and Frappe Helpdesk | Open examples of ticket handling and conversations. Znuny also has an extension for local language models. [1][2] |
| CISO Assistant | Open building blocks for risk and compliance work. An integration needs a fixed data contract. [3] |

## Platform requirements

Five properties matter for the intended platform.

1. **Truly open source** (OSI licence, self-hostable)
2. **A modern, fast interface** that holds its own against Freshservice or TOPdesk
3. **AI built in from the start**, working with local or European models too
4. **EU focus**: sovereign hosting, GDPR, available in Dutch
5. **Cbw/NIS2 incident reporting** as part of the incident process

## Circumstances that affect use

- **The Dutch Cybersecurity Act (Cyberbeveiligingswet, Cbw) has been in force since 15 August 2026.** [4] Reporting obligation: early warning within 24 hours, notification within 72 hours, final report within a month. [5][6] Reports go through mijn.ncsc.nl. [7] Organisations must determine themselves whether the act applies to them. [4]
- **Sovereignty.** The EU is working on a Tech Sovereignty Package with risk assessments for sensitive public procurement. [8] According to CNBC this does not apply directly to companies, so the direct effect is mainly in the public sector. [9] A European ranking counts **38 European ITSM alternatives** and gives iTop and GLPI the highest scores. [10] The demand for European options already exists.
- **Model choice.** When choosing a local or European language model, an administrator can take cost and the processing of sensitive data into account.

## What maintenance takes

- **Migration.** Service desks often have years of customisation and historical data. Moving needs a reproducible import and a check of permissions.
- **Model quality.** Suggestions must be evaluable per workflow. An agent must be able to see which text a model suggested.
- **Compliance load.** ISO 27001, BIO (for Dutch government), GDPR and data processing agreements, and the EU AI Act.
- **Maintenance.** Every integration needs compatibility tests for new versions of the external system.

## The breadth of the platform

**ServiceNow is broad and moves fast.** In 2026 the platform covers more than 25 products in nine workflow families. [11] This year alone added:
- **Otto**, which merges Now Assist and Moveworks [12]
- **Action Fabric**, which opens the platform to external agents through an MCP server [13]
- **AI Control Tower**, now in every package [12]
- A new data layer with **RaptorDB Pro** and **Workflow Data Fabric** [14]

For the order of work, what counts is which functions people use every day to report, handle and follow work.

**What makes it feasible:**

1. **A shared core.** Case Management uses the same metadata, permissions and timeline as the modules that follow. The comparison with Frappe and the choice for our own core are in the [architecture](03-architectuur.md#platformkeuze-frappe-of-eigen-kern).
2. **Integrating instead of rebuilding** for monitoring, vulnerabilities, threat intelligence, identity and network documentation (Zabbix, Prometheus, DefectDojo, OpenCTI, Keycloak, NetBox, ...). See the [feature map](02-product-en-functiekaart.md).
3. **Well-defined deliveries.** A pre-release lets people try the behaviour and the installation on their own. See the [roadmap](04-deelprojecten-en-roadmap.md).
4. **Partners and community** who lead modules themselves over time.

## Conditions for feasibility

1. Test the core and the access-control model with the Case Management scenarios.
2. Describe per module which workflow someone can complete from start to finish. Feed findings from issues and discussions into the next release.
3. **Migration paths** from ServiceNow, TOPdesk, GLPI, Zendesk and Freshdesk. The cost of switching is the biggest barrier.
4. Make installation, upgrades and recovery reproducible and keep the instructions up to date.
5. Record security findings and maintenance agreements. The [decision log](06-risicos-en-beslissingen.md) describes the open questions about governance and the trademark.

## Sources

1. [Open Source ITSM: 13 free service-desk tools (2026)](https://www.openmsp.ai/blog/open-source-itsm)
2. [Znuny – Self-hosted AI for your service desk](https://www.znuny.com/blog/znuny-llm)
3. [Help Net Security – CISO Assistant](https://www.helpnetsecurity.com/2026/01/14/ciso-assistant-open-source-cybersecurity-management-grc/)
4. [Rijksoverheid – Cbw en Wwke vanaf vandaag van kracht](https://www.rijksoverheid.nl/actueel/nieuws/2026/08/15/cyberbeveiligingswet-en-wet-weerbaarheid-kritieke-entiteiten-vanaf-vandaag-van-kracht)
5. [CMS – Meldplicht onder de Cyberbeveiligingswet](https://cms.law/en/nld/publication/meldplicht-onder-de-cyberbeveiligingswet)
6. [ICTRecht – Factsheet NIS2/Cbw](https://www.ictrecht.nl/hubfs/Kennisdocumenten/Factsheets/Factsheet%20NIS2Cyberbeveiligingswet%20(Cbw)%201.pdf)
7. [NCSC – Infosheet meldplicht](https://www.ncsc.nl/api/media/sites/default/files/Infosheet%2Bmeldplicht.pdf)
8. [EU Perspectives – Brussels is moving to act](https://euperspectives.eu/2026/05/europe-remains-too-dependent-on-technologies-controlled-elsewhere/)
9. [CNBC – EU weighs restricting US cloud for sensitive government data](https://www.cnbc.com/2026/05/07/eu-commission-cloud-sensitive-data.html)
10. [EU Sovereignty Score – ITSM: 38 European alternatives](https://eusovereigntyscore.eu/en/categories/itsm)
11. [Redress Compliance – ServiceNow Products List 2026](https://redresscompliance.com/servicenow-products-list-2026)
12. [Techzine – ServiceNow makes its entire portfolio AI-native](https://www.techzine.eu/news/applications/140342/servicenow-makes-its-entire-portfolio-ai-native-for-every-customer/)
13. [The Register – ServiceNow clears agents for landing](https://theregister.com/2026/05/05/servicenow_clears_agents_for_landing/)
14. [ServiceNow – Real-time data foundation (RaptorDB Pro, Workflow Data Fabric)](https://newsroom.servicenow.com/press-releases/details/2026/ServiceNow-launches-the-real-time-data-foundation-that-puts-autonomous-AI-to-work-across-the-enterprise/default.aspx)
