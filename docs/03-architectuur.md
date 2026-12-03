# 03 – Architectuur

*Voorstel. De platformkeuze wordt in fase 0 met een technische spike bevestigd.*

## Principes

1. **Platform eerst.** Eén datamodel, één CMDB, één workflowmotor, één rechtenmodel. Elk deelproject is een app op [Servry Core](../projecten/core.md).
2. **Eén instantie per klant.** Elke klant krijgt een eigen database en omgeving, net als bij ServiceNow en bij Frappe-"sites". Dat geeft sterke isolatie; het beheer van al die instanties gebeurt centraal.
3. **Upgradeveilig maatwerk.** Kern en maatwerk zijn strikt gescheiden (eigen velden, eigenschapsaanpassingen, eigen apps). Een upgrade breekt geen maatwerk; dat wordt automatisch getest.
4. **Configuratie als code.** Alle configuratie is te exporteren naar git, te reviewen via pull requests en via CI uit te rollen van test naar productie. Dit vervangt de update sets van ServiceNow.
5. **Integreren via vaste afspraken.** Externe motoren (monitoring, scanners, identiteitsbeheer) leveren gegevens aan in een vast formaat. Servry bezit de workflow, het record en de CMDB.
6. **AI is optioneel, vervangbaar en controleerbaar.**
7. **Alleen OSI-licenties** in alle afhankelijkheden.
8. **Open standaarden:** OIDC/SAML/SCIM, OpenAPI, BPMN 2.0/DMN, OpenTelemetry, CycloneDX/SPDX, OSCAL, MCP.
9. **TM Forum aan de rand.** TM Forum Open API's als vertaallaag naar buiten, met dezelfde rechten; de kern en het datamodel blijven van Servry. Zie [09 – Doelarchitectuur en opleveringen](09-doelarchitectuur-en-opleveringen.md).

## Overzicht

*De volledige doelarchitectuur en de opleveringen (Servry 1.0, 2.0 en 3.0) staan in [09 – Doelarchitectuur en opleveringen](09-doelarchitectuur-en-opleveringen.md).*

```mermaid
flowchart TB
  subgraph Kanalen
    direction LR
    Portaal[Portalen] --- Mail[E-mail] --- Chat[Chat / WhatsApp] --- Mob[Mobiel] --- API[API / MCP]
  end

  subgraph Apps["Apps (deelprojecten)"]
    direction LR
    ITSM --- CSM --- HR --- Field --- ITOM --- SecOps --- GRC --- Overig[...]
  end

  subgraph Core["Servry Core"]
    direction LR
    Data[Datamodel + taakbasis + rechten] --- Flow[Flow: workflow, SLA, BPMN] --- CMDB[CMDB + dienstenmodel] --- AI[AI-laag + governance] --- Connect[Connect + Bridge] --- Inzicht[Inzicht]
  end

  subgraph Opslag
    direction LR
    DB[(Relationele database)] --- Obj[(S3-compatibele objectopslag)] --- OLAP[(Analytische opslag - later)]
  end

  Bronnen["Externe bronnen: monitoring (Zabbix, Prometheus, OTel), scanners (DefectDojo, Wazuh), IAM (Keycloak, Entra), NetBox, cloud-API's, ERP"]

  Kanalen --> Apps --> Core --> Opslag
  Bronnen --> Connect
```

## Platformkeuze: Frappe of eigen kern

**Waarom dit verandert ten opzichte van het eerste plan.** Bij één afgebakend product was nieuw bouwen in TypeScript logisch. Nu het doel de volledige breedte van ServiceNow is, wordt het hergebruik van een bestaand, metadata-gedreven platform doorslaggevend. Anders gaan er jaren op aan de basis.

> **Besluit (2 december 2026): eigen kern.** De eerste versie is gebouwd als lichte kern in TypeScript op Node.js, zonder externe afhankelijkheden (zie [De code](../README.md#de-code)). Redenen:
> 1. **Rechten zijn het speerpunt.** Het rechtenmodel van Frappe (rol per DocType plus "user permissions") is te grof voor voorwaardelijke regels op record- en veldniveau die zowel lijsten filteren als losse records controleren. Zie [07 – Rechtenmodel](07-rechtenmodel.md).
> 2. **Modules als losse pakketten.** Elk deelproject is een npm-pakket met tabellen, regels en hooks als data, en kan een eigen repository worden.
> 3. **Bouwsnelheid.** Met AI-ondersteuning is de basis in dagen te bouwen in plaats van de geschatte 1,5–2 jaar; het voordeel van Frappe (tijd) weegt daardoor veel minder zwaar.
>
> De spikecriteria hieronder blijven gelden als eisen aan de eigen kern. Bestaande open-source apps (Frappe Helpdesk, CRM, HR) blijven bruikbaar als inspiratie en voor import, niet als codebasis.

*Oorspronkelijke afweging, ter achtergrond:*

| | **Frappe Framework** | **Eigen kern (TypeScript + PostgreSQL)** |
|---|---|---|
| Licentie | MIT [1] | Eigen keuze |
| Lijkt op het Now Platform | Sterk: DocTypes (metadata-gedreven tabellen en formulieren), automatische REST API, rechten, workflows, scripts, apps, sites per klant | Moet allemaal gebouwd worden |
| Herbruikbare apps | Helpdesk en CRM (AGPLv3), ERPNext (GPLv3, incl. assets, projecten, inkoop), Frappe HR (GPLv3), Insights, Builder [1] | Geen |
| Tijd tot een bruikbare basis | Maanden | 1,5–2 jaar |
| Database | MariaDB standaard; PostgreSQL in bèta en grotendeels door de community onderhouden [2] | PostgreSQL |
| Taal en stack | Python + Vue (Frappe UI) | TypeScript + React |
| Risico's | Afhankelijk van de koers van Frappe Technologies (te beperken: MIT, forkbaar); de oude "Desk"-interface oogt als ERP; overerving tussen tabellen niet standaard | Veel bouwwerk; de breedte komt traag |

### Spikecriteria

Vier weken, met één echte flow (incident → probleem → change, met CMDB-koppeling en een klantzaak die escaleert):

| # | Criterium | Hard? |
|---|---|---|
| 1 | **Gedeelde taakbasis** te modelleren: één wachtrij "mijn werk" over ITSM, CSM en HR heen, met gedeelde SLA-motor (zie hieronder) | Ja |
| 2 | **Prestaties:** lijst- en zoekresponstijd p95 < 1 s bij 10 mln taken en 2 mln CI's | Ja |
| 3 | **Rechten op record- en veldniveau**, inclusief voorwaardelijke regels ("alleen eigen groep", "alleen eigen account") | Ja |
| 4 | **Upgradeveilig maatwerk:** maatwerk overleeft een minor- en een major-upgrade van het framework | Ja |
| 5 | **Configuratie als code:** volledige app-configuratie via git exporteren en importeren, zonder handwerk | Ja |
| 6 | **Interface:** de agentwerkplek in Frappe UI haalt het niveau van moderne tools (getest met 5 servicedeskmedewerkers) | Nee, wel zwaar |
| 7 | **Database:** MariaDB volstaat; vectorzoeken via MariaDB (vectorondersteuning in recente versies, controleren) of aparte vectoropslag | Nee |
| 8 | **Governance:** contact met Frappe-maintainers; een fork-scenario is uitgewerkt | Nee |

**Valt één hard criterium af?** Dan bouwen we een eigen kern in TypeScript + PostgreSQL. Dat is langzamer; de eerste golf van de roadmap schuift dan ~6–9 maanden op.

## Modulaire opbouw

- **Elk deelproject is een eigen pakket en repository** (`@servry/core`, `@servry/case-management`, `@servry/crm-connectors`, later `@servry/itsm`, ...). Klanten installeren alleen wat ze gebruiken.
- **Taakbasis.** ServiceNow laat alle werkitems erven van één tabel `task`. Servry gebruikt geen overerving tussen tabellen, dus het voorstel is:
  - Elk werkitem (Incident, Case, HRCase, WorkOrder, SecurityIncident...) is een eigen DocType dat een gedeelde **taakinterface** implementeert (velden + gedrag via een gedeelde controller).
  - Een centrale **TaakIndex** houdt per werkitem de gedeelde velden bij (toegewezen aan, groep, prioriteit, SLA-stand, status). Wachtrijen, de SLA-motor, "mijn werk" en rapportages over apps heen draaien daarop.
- **Uitbreidingspunten in Core:** hooks voor taakgebeurtenissen, gedeelde componenten voor de werkplek, registratie van AI-taken, CMDB-klassen, portaalwidgets.
- **Een app mag Core niet forken.** Heeft een app iets nodig, dan gaat dat via de architectuurraad naar Core.

## Kern van het datamodel

```
Core
 ├─ Organisatie, Persoon, Afdeling, Locatie, Kantooruren
 ├─ Gebruiker, Groep, Rol, Toegangsregel
 ├─ TaakIndex           (gedeelde velden van elk werkitem)
 ├─ Tijdlijn            (onveranderlijk: wijzigingen, notities, berichten, AI-acties)
 ├─ SLA-beleid, SLA-timer, Goedkeuring
 ├─ Kennisartikel       (+ vector)
 ├─ ConfiguratieItem, CI-relatie, CI-klasse
 ├─ Dienst-model        (bedrijfsdienst → dienstaanbod → applicatiedienst → CI; technische dienst)
 ├─ AI-actie            (model, prompt-versie, input-hash, output, geaccepteerd/aangepast/afgewezen, door wie)
 ├─ AI-agent            (register: doel, rechten, eigenaar, status)
 └─ EigenVeld-definitie (per objecttype)

Apps (voorbeelden)
 ├─ ITSM:  Incident, Probleem, Change, Verzoek, CatalogusItem, CbwMelding
 ├─ CSM:   Account, Contract, Entitlement, InstalledBaseItem, Klantzaak, Enquête
 ├─ HR:    HRZaak, Levensgebeurtenis, Medewerkerdocument
 └─ Field: Werkorder, Afspraak, Monteur, Onderdeelgebruik
```

Het **dienstenmodel** volgt de logica van ServiceNow's CSDM (bedrijfsdiensten, applicatiediensten, technische diensten). Het wordt als open specificatie gepubliceerd, zodat ook andere tools het kunnen gebruiken.

## Integratie: Connect en Bridge

- **Cloud native eerst.** Waar Servry iets koppelt, ondersteunt het standaard de CNCF-manier: CloudEvents voor gebeurtenissen (naar Knative, Argo Events, Dapr of Kafka via Strimzi), Prometheus en OpenTelemetry (OTLP) voor metrics, traces en logs, Helm voor de uitrol, later CloudNativePG en OIDC (Keycloak/Dex). Servry zelf hoeft geen CNCF-project te worden. Zie [08 – Cloud native koppelingen](08-cloud-native-koppelingen.md).
- **Connect** is de integratielaag: connectoren met een vast contract (authenticatie, mapping, foutafhandeling, logging), plus een bibliotheek van kant-en-klare koppelingen. De Activepieces-kern (MIT) wordt geëvalueerd als basis. n8n is ongeschikt als ingebouwde motor vanwege de licentie.
- **Bridge** is de tegenhanger van de MID Server: een lichte agent in het netwerk van de klant. Hij maakt alleen uitgaande verbindingen en doet discovery (osquery, SNMP, cloud-API's) en koppelingen met systemen op locatie.
- **Inname van events:** webhooks voor Prometheus Alertmanager en Zabbix, plus OpenTelemetry. Ontdubbelen en correleren gebeurt in Servry Events.
- **Identificatie en reconciliatie:** elke import (discovery, NetBox, Intune, ERP) loopt door één motor die bepaalt welk CI het is en welke bron leidend is, net als de Identification & Reconciliation Engine van ServiceNow.

## AI-laag en governance

- **AI-gateway** met een OpenAI-compatibele interface: Mistral (EU), Azure OpenAI (EU-regio), Anthropic, en lokaal via vLLM of Ollama. Te kiezen per instantie.
- **RAG** op kennis, opgeloste werkitems en de CMDB.
- **Agents** krijgen expliciete rechten (zoals een gebruiker), staan in het agentregister en kunnen per actie worden uitgezet. Automatisch uitvoeren gebeurt alleen met goedkeuring en een mogelijkheid om terug te draaien.
- **MCP-server:** externe agents (ook die van klanten) werken via dezelfde rechten en dezelfde audit. Dit is het open antwoord op ServiceNow's Action Fabric en AI Control Tower.
- **Evaluatie:** elke geaccepteerde, aangepaste of afgewezen suggestie wordt een meetpunt; per instantie is zichtbaar hoe goed de AI werkt. Dat ondersteunt ook de transparantie-eisen uit de EU AI Act.
- **Privacy:** persoonsgegevens kunnen optioneel worden gemaskeerd voor externe providers. Geen training op klantdata zonder toestemming.

## Configuratie als code en upgrades

- Alle configuratie (eigen velden, formulieren, rechten, flows, SLA-beleid, catalogusitems) is te exporteren als YAML/JSON naar een git-repository per klant.
- **Werkwijze:** wijzigen in de testomgeving → exporteren → pull request → review → CI past toe op acceptatie en productie.
- Upgrades draaien eerst automatisch op een kopie, met een rapport van conflicten. Zo ontstaan er geen verrassingen achteraf.

## Hosting en uitrol

| Variant | Voor wie | Hoe |
|---|---|---|
| **Zelf hosten (klein)** | Scholen, kleine organisaties, MSP's | Docker Compose |
| **Zelf hosten (groot)** | Grotere organisaties | Helm-chart voor Kubernetes (gebouwd: [`deploy/helm/servry`](../deploy/helm/servry)); eenvoudig met PostgreSQL (CloudNativePG) of met een eigen database via een connector |
| **Servry Cloud** | Iedereen die het niet zelf wil | Eén instantie per klant op een Europese cloudprovider (keuze in fase 0/1: bijv. Scaleway, OVHcloud of Hetzner); data uitsluitend in de EU |

## Beveiliging en compliance

- Streefniveau **OWASP ASVS niveau 2**; jaarlijkse pentest per app vanaf v1.0.
- **Supply chain:** SBOM per release, ondertekende images, afhankelijkheden automatisch scannen.
- **ISO 27001** voor Servry Cloud; **BIO**-mapping voor overheidsklanten.
- AVG: verwerkersovereenkomst-sjabloon, bewaartermijnen per objecttype, export en verwijdering per persoon.
- Audit log is alleen aan te vullen; export naar een SIEM.

## Open technische keuzes

| Keuze | Opties | Voorlopig |
|---|---|---|
| Platform | Frappe · eigen kern (TypeScript + PostgreSQL) | **Eigen kern** (besloten, gebouwd) |
| Database | Alleen PostgreSQL · meerdere databases via connectors | **Beide** (besloten): eenvoudig met meegeleverde PostgreSQL, of via `servry setup` een connector voor de PostgreSQL- of MySQL-familie. SQLite alleen om te proberen en voor tests. NoSQL alleen als aanvulling via de gebeurtenissen ([beslissing 11](06-risicos-en-beslissingen.md#11-nosql--besloten-alleen-als-aanvulling)). Zie [09](09-doelarchitectuur-en-opleveringen.md#database-eenvoudig-of-met-connector) |
| Gebeurtenissen | Eigen webhooks · CloudEvents via een broker | **CloudEvents met transactionele outbox** naar één broker (besloten, gebouwd) |
| Observability | Alleen Prometheus · OpenTelemetry-SDK (npm) · eigen OTel-implementatie | **Prometheus-`/metrics` plus OpenTelemetry via OTLP/HTTP** met de standaard `OTEL_*`-variabelen, zonder npm-afhankelijkheden (gebouwd). gRPC en databasespans later |
| Workflowmotor | Frappe Workflow + eigen uitbreiding · SpiffWorkflow (BPMN, LGPL) · Flowable (Apache 2.0) | Frappe Workflow in v1; BPMN evalueren voor Studio |
| Integratiebasis | Activepieces-kern (MIT) · eigen connectorframework | Evalueren in project Studio & Connect |
| Analytische laag | Frappe Insights · Apache Superset · ClickHouse/DuckDB | Insights in v1; analytische opslag later |
| Cloudprovider | Scaleway · OVHcloud · Hetzner · anders | Kiezen in fase 0/1 |

## Bronnen

1. [Frappe – License and trademark](https://docs.frappe.io/legal/others/license-and-trademark)
2. [Frappe Framework – Basics (MariaDB standaard, PostgreSQL bèta)](https://docs.frappe.io/framework/basics) en [Frappe Forum – Postgres support](https://discuss.frappe.io/t/postgres-support/162440)
