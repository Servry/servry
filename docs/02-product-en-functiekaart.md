# 02 – Product en functiekaart

## Visie

> **Alles wat ServiceNow kan, volledig open source.**
> Eén platform, één datamodel, één CMDB en één workflowmotor, met alle workflows als apps erbovenop. Zelf te hosten of in de EU gehost. Geen gesloten enterprise-editie.

## Ontwerpregels

Deze regels komen voort uit de [verbetervoorstellen](../README.md#verbetervoorstellen) en gelden voor elke module.

1. **Eén platform, één datamodel.** Elke module is een app op dezelfde kern. Elk werkitem (incident, change, HR-zaak, klantzaak, werkorder, beveiligingsincident) deelt één taakbasis: SLA's, toewijzing, goedkeuringen en tijdlijn. Dat is ook het geheim achter de kracht van ServiceNow.
2. **Integreren waar goede open source bestaat, bouwen waar het gat zit.** Monitoring, scanners en identiteitsbeheer leveren gegevens aan; Servry bezit de workflow, het record en de CMDB. **Cloud native eerst:** waar Servry koppelt, ondersteunt het standaard de CNCF-manier ([08](08-cloud-native-koppelingen.md)).
3. **Upgradeveilig aanpassen en configuratie in git.**
4. **Open standaarden voor uitwisseling:** BPMN 2.0/DMN, OpenAPI, CloudEvents, OIDC/SAML/SCIM, OpenTelemetry, Prometheus-metrics, CycloneDX/SPDX, OSCAL, MCP.
5. **AI overal, maar open en controleerbaar.**
6. **100% open source**, ook in de afhankelijkheden. Alleen licenties die door de OSI zijn goedgekeurd.

## Wie gebruikt welke functies?

| Werkplek | Voorbeeld |
|---|---|
| Servicedesk en klantenservice | Een contactpersoon meldt een zaak. De behandelaar ziet het contract en de afgesproken reactietijd. |
| IT-beheer en buitendienst | Een beheerder volgt welke dienst geraakt is door een storing. Een monteur ziet de werkorder voor de betrokken locatie. |
| Beveiliging en risicobeheer | Een team legt de afhandeling van een incident vast en controleert de meldtermijn. |

De kaart hieronder geeft de breedte van het ontwerp weer. De [opleveringen](09-doelarchitectuur-en-opleveringen.md) bepalen wanneer functies in Servry beschikbaar komen.

## Functiekaart: ServiceNow → Servry

**Aanpak:**
- **Bouwen**: een eigen app op het Servry-platform.
- **Hergebruik**: een bestaande open-source app op hetzelfde framework overnemen en uitbreiden. Dit hangt af van de [platformkeuze](03-architectuur.md#platformkeuze-frappe-of-eigen-kern).
  > **Let op (2 december 2026):** gekozen is voor een eigen kern. Waar hieronder "Hergebruik" met een Frappe-app staat, betekent dat nu: zelf bouwen op de Servry-kern, met die app als voorbeeld en als importbron. Core (datamodel, rechten, scripts) is al gebouwd; zie [De code](../README.md#de-code).
- **Integreren**: een bestaand open-source project levert de motor of de gegevens; Servry levert workflow, record en interface.

*Licenties zijn naar beste weten ingevuld en worden in golf 0 per component gecontroleerd. Licenties kunnen veranderen, zoals Zabbix en HashiCorp lieten zien.*

### A. Platform: de basis onder alles

| ServiceNow | Servry-module | Aanpak | Open-source bouwstenen (licentie) | Golf |
|---|---|---|---|---|
| Datamodel, tabellen, formulieren, lijsten | Core | Hergebruik + bouwen | Frappe Framework (MIT): DocTypes, formulieren, lijsten | 1 |
| Rollen en toegangsregels (ACL's) | Core | Hergebruik + uitbreiden naar veld- en recordniveau | Frappe-rechtenmodel | 1 |
| Business rules, scripting | Core | Hergebruik | Server- en clientscripts in Frappe (Python/JS) | 1 |
| Scoped apps, app store | Core | Hergebruik | Frappe-apps + bench | 1 |
| Update sets | Core: **configuratie als code** | Bouwen (verbetering) | Frappe-fixtures en -export als basis | 1 |
| Flow Designer, Process Automation, beslistabellen | Flow | Bouwen + integreren | Frappe Workflow; BPMN-motor: SpiffWorkflow (LGPL) of Flowable (Apache 2.0) | 1–2 |
| Integration Hub, spokes | Connect | Bouwen + integreren | Activepieces-kern (MIT) evalueren als connectorbibliotheek | 2 |
| MID Server | Connect: **Bridge** (agent op locatie) | Bouwen | Lichtgewicht agent, alleen uitgaande verbinding | 2 |
| REST/Table API, webhooks | Core | Hergebruik | Automatische REST API per DocType | 1 |
| SLA-motor, toewijzingsregels, notificaties | Core | Bouwen | — | 1 |
| Service Portal, Employee Center, UI Builder | Portal | Bouwen | Frappe UI (Vue), Frappe Builder (AGPL) | 1–2 |
| Kennisbeheer | Kennis | Hergebruik + uitbreiden | Kennisbank van Frappe Helpdesk (AGPL) | 1 |
| Rapportages, Performance Analytics | Inzicht | Integreren | Frappe Insights (AGPL) of Apache Superset (Apache 2.0) | 1–2 |
| RaptorDB (operationeel + analytisch) | Inzicht | Integreren | ClickHouse (Apache 2.0) of DuckDB (MIT) als analytische laag | 3 |
| Workflow Data Fabric (externe data zonder kopiëren) | Connect | Bouwen + integreren | Trino (Apache 2.0) evalueren voor federatieve queries | 4 |
| Virtual Agent, Otto (Now Assist + Moveworks), AI-agents | AI | Bouwen | Open modellen via vLLM (Apache 2.0); EU-providers; MCP | 1–3 |
| AI Control Tower | AI: governance | Bouwen | Audit-tijdlijn vanaf dag één; register van agents en rechten | 1–2 |
| Action Fabric / MCP-server | AI | Bouwen | Model Context Protocol (open specificatie) | 2 |
| App Engine, App Engine Studio (low-code) | Studio | Hergebruik + bouwen | DocType-builder van Frappe, Frappe Builder | 2 |
| RPA Hub | Studio | Integreren | Robot Framework (Apache 2.0) | 4 |
| Process Mining | Inzicht | Integreren | PM4Py (licentie controleren) | 4 |
| Mobiele apps | Mobile | Bouwen | Eerst een PWA, daarna een native app indien nodig | 2–3 |

### B. CMDB en assets

| ServiceNow | Servry-module | Aanpak | Open-source bouwstenen (licentie) | Golf |
|---|---|---|---|---|
| CMDB, CSDM, identificatie en reconciliatie | CMDB | Bouwen | Open dienstenmodel (zie [architectuur](03-architectuur.md#kern-van-het-datamodel)); NetBox (Apache 2.0) als bron voor netwerk en datacenter | 1 |
| Hardware Asset Management | Assets | Hergebruik + bouwen | ERPNext Assets (GPLv3) | 2 |
| Software Asset Management | Assets | Bouwen | SBOM's via CycloneDX en SPDX | 2 |
| Enterprise Asset Management (onderhoud) | Assets | Hergebruik | ERPNext-onderhoudsmodule (GPLv3) | 3 |

### C. IT-workflows

| ServiceNow | Servry-module | Aanpak | Open-source bouwstenen (licentie) | Golf |
|---|---|---|---|---|
| ITSM: incident, probleem, change, verzoek, catalogus, major incident | ITSM | Bouwen, met Helpdesk als startpunt | Frappe Helpdesk (AGPL) | 1 |
| On-call en roosters | ITSM | Bouwen | — | 2 |
| DevOps Change Velocity | ITSM | Integreren | Forgejo, GitLab, GitHub via webhooks | 2 |
| Discovery | Discovery | Integreren + bouwen | osquery (Apache 2.0/GPLv2), GLPI Agent (GPLv2), API's van cloudproviders, SNMP | 2 |
| Service Mapping | Discovery | Bouwen | OpenTelemetry-traces (Apache 2.0) als bron | 3 |
| Event Management / AIOps | Events | Integreren + bouwen | Prometheus Alertmanager (Apache 2.0), Zabbix (AGPLv3), OpenTelemetry | 2 |
| Cloud provisioning, orchestration | Orchestrate | Integreren | OpenTofu (MPL 2.0), Ansible (GPLv3) | 3 |
| SPM/PPM: demand, project, portfolio, resources | Portfolio | Hergebruik of integreren | ERPNext Projects (GPLv3) of OpenProject (GPLv3) | 3 |

### D. Beveiliging en risico

| ServiceNow | Servry-module | Aanpak | Open-source bouwstenen (licentie) | Golf |
|---|---|---|---|---|
| — (geen NL-standaard) | **Cbw/NIS2-incidentmelding** | Bouwen | Klokken voor 24 uur, 72 uur en een maand; export voor mijn.ncsc.nl | 1 |
| Security Incident Response | SecOps | Bouwen + integreren | Wazuh (GPLv2) als bron, MISP (AGPLv3) | 3 |
| Vulnerability Response | SecOps | Integreren | DefectDojo (BSD-3); scanners via import | 3 |
| Threat Intelligence | SecOps | Integreren | OpenCTI (Apache 2.0), MISP | 3 |
| Exposure management (Armis) | SecOps | Bouwen | Combinatie van Discovery, CMDB en kwetsbaarheden | 4 |
| Identity security (Veza), identity governance | Identity | Integreren | Keycloak (Apache 2.0), midPoint (Apache 2.0, controleren) | 4 |
| IRM/GRC: beleid, compliance, risico, audit | GRC | Bouwen + integreren | OSCAL (NIST, publiek domein) als contentformaat; CISO Assistant (AGPL-kern) als partner of bron | 3 |
| Third-party risk | GRC | Bouwen | — | 3 |
| BCM, operationele weerbaarheid (DORA) | GRC | Bouwen | — | 3 |
| Privacybeheer (AVG) | GRC | Bouwen | — | 3 |
| ESG | ESG | Bouwen | — | 4 |

### E. Medewerkers

| ServiceNow | Servry-module | Aanpak | Open-source bouwstenen (licentie) | Golf |
|---|---|---|---|---|
| HR Service Delivery: HR-zaken, in- en uitdienst, documenten | HR | Hergebruik + bouwen | Frappe HR (GPLv3) | 2 |
| Employee Center (één portaal voor alles) | Portal | Bouwen | — | 2 |
| Workplace Service Delivery: ruimtes, werkplekken, bezoekers, facilitair | Workplace | Bouwen | — | 3 |
| Legal Service Delivery: verzoeken, zaken, contracten | Legal | Bouwen + integreren | Docassemble (MIT) voor documentgeneratie | 4 |

### F. Klanten en buitendienst

| ServiceNow | Servry-module | Aanpak | Open-source bouwstenen (licentie) | Golf |
|---|---|---|---|---|
| CSM: zaken, accounts, contacten, omnichannel, klantportaal | CSM | Hergebruik | Frappe Helpdesk (AGPL), Frappe CRM (AGPL), Chatwoot-kern (MIT) | 3 |
| Field Service Management: werkorders, planning, dispatch, mobiel | Field | Bouwen + integreren | VROOM (BSD-2) voor routeoptimalisatie, OR-Tools (Apache 2.0) voor planning, OpenStreetMap | 3 |
| Sales & Order Management, CPQ | Sales | Hergebruik | Frappe CRM, ERPNext Selling (GPLv3) | 4 |
| Sectoroplossingen (overheid, zorg, telecom, financieel) | Sectorpakketten | Bouwen met partners | — | 4 |

### G. Financiën en inkoop

| ServiceNow | Servry-module | Aanpak | Open-source bouwstenen (licentie) | Golf |
|---|---|---|---|---|
| Procurement, source-to-pay, crediteuren, leveranciers | Inkoop | Hergebruik | ERPNext Buying en Accounts (GPLv3) | 4 |

## Dekking per golf (aantal functies uit de kaart)

| Golf | Nieuw beschikbaar | Cumulatief | Samenvatting |
|---|---|---|---|
| 1 | Platformkern, ITSM, CMDB, kennis, rapportage v1, AI v1, Cbw | ~30% | Bruikbaar als volwaardig ITSM-platform |
| 2 | Discovery, events, assets, HR + Employee Center, Connect + Bridge, Studio, MCP, mobiel | ~60% | IT-operations en medewerkersdiensten |
| 3 | SecOps, GRC, CSM, buitendienst, portfolio, workplace, service mapping, analytics | ~85% | Het overgrote deel van wat ServiceNow-klanten echt gebruiken |
| 4 | Exposure, identiteit, legal, ESG, sales/CPQ, inkoop, sectorpakketten, data fabric, RPA, process mining | ~100% | Volledige breedte |

*De percentages zijn ruwe tellingen van de rijen in deze kaart, niet gewogen naar gebruik. Per module geldt de 80/20-regel: eerst de functies die het meest worden gebruikt (te toetsen aan gebruiksscenario’s en feedback op pre-releases).*

## Wat Servry beter wil doen dan ServiceNow

| Pijnpunt bij ServiceNow | Servry |
|---|---|
| Elke module en AI-functie is een aparte aankoop | Alle modules en koppelingen zijn onder dezelfde open licentie te gebruiken |
| Update sets zijn foutgevoelig | Configuratie als code in git, met review en CI |
| Upgrades breken maatwerk ("skipped records") | Strikte scheiding tussen kern en maatwerk, plus automatische upgradetests |
| Afhankelijk van één leverancier en zijn partners | Zelf hosten, overstappen naar een andere partner of forken kan altijd |
| Data in een Amerikaanse SaaS | Eigen omgeving of EU-cloud |
| AI als black box met verbruikstegoeden | Eigen of lokaal model, elke AI-actie te controleren |
| Nederlandse wetgeving moet je zelf inrichten | Cbw, BIO, AVG en DORA standaard meegeleverd (via OSCAL-content) |
