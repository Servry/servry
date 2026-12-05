# Servry

*service you own*

> **Alles wat ServiceNow kan, volledig open source.**
> Eén platform met één datamodel en één CMDB, waarop losse deelprojecten (ITSM, CSM, HR, buitendienst, GRC, ...) als apps draaien. Zelf te hosten of in de EU gehost, 100% AGPLv3, zonder gesloten enterprise-editie.

**Status:** eerste werkende versie: Core, Case Management en CRM-koppelingen, met cloud native koppelingen (CloudEvents, Kafka via Strimzi, Prometheus, OpenTelemetry, Helm) (3 december 2026). Zie [De code](#de-code).
**Probeer Servry zelf.** Start de [lokale demo](#de-code), maak een zaak aan als contactpersoon en bekijk diezelfde zaak als behandelaar. Deel wat je tegenkomt via een issue. De [roadmap naar 1.0](docs/09-doelarchitectuur-en-opleveringen.md) laat zien welke onderdelen nog in ontwikkeling zijn.

---

## In het kort

- **Doel:** de volledige functionaliteit van ServiceNow als open source: IT, klantenservice, HR, buitendienst, beveiliging, risico en meer. Zie de [functiekaart](docs/02-product-en-functiekaart.md).
- **Aanpak:** losse modules delen het datamodel, de rechten en de tijdlijn van [Servry Core](projecten/core.md). Bijdragers kunnen per module bouwen, testen en documenteren.
- **Eerste module:** Case Management ([CSM](projecten/csm.md)), op een eigen lichte kern. ITSM volgt op dezelfde kern.
- **Haalbaarheid:** de code van een module is snel geschreven (deze versie is in één sessie gebouwd). Wat tijd kost, is een module productierijp maken: echte gebruikers, beveiligingsaudits, koppelingen met echte systemen, migraties en onderhoud. De eerdere schatting van 4–5 jaar voor de volledige breedte ging uit van een menselijk team zonder AI-ondersteuning. Zie [haalbaarheid](docs/01-haalbaarheid.md).

## Verbetervoorstellen

Dit zijn de verbeteringen die in het plan zijn verwerkt, bovenop "ServiceNow nabouwen":

| # | Verbetervoorstel | Waarom | Uitgewerkt in |
|---|---|---|---|
| 1 | **Platform eerst, dan apps.** Eén datamodel, taakbasis, CMDB, rechten en AI-laag voor alle projecten | De echte kracht van ServiceNow is het platform; zonder gedeelde kern krijg je losse tools | [Core](projecten/core.md), [architectuur](docs/03-architectuur.md#modulaire-opbouw) |
| 2 | **Eigen lichte kern met een modern rechtenmodel**: regels als data, één regel = SQL-filter én recordcontrole, uitleg per record | Rechten zijn het speerpunt; ServiceNow-achtige ACL's per record zijn traag en lastig te doorgronden | [Rechtenmodel](docs/07-rechtenmodel.md), [architectuur](docs/03-architectuur.md#platformkeuze-frappe-of-eigen-kern) |
| 3 | **Integreren waar goede open source bestaat, cloud native eerst**: waar Servry iets koppelt, ondersteunt het standaard de CNCF-manier (CloudEvents, Kafka via Strimzi, Knative, Prometheus, OpenTelemetry, Helm; later CloudNativePG en Keycloak/Dex). Daarnaast Zabbix, DefectDojo, OpenCTI, NetBox, ... | Niet alles zelf bouwen, geen eigen protocollen; Servry bezit de workflow en de CMDB | [Cloud native koppelingen](docs/08-cloud-native-koppelingen.md), [functiekaart](docs/02-product-en-functiekaart.md) |
| 4 | **Afgebakende deelprojecten** | Een module heeft eigen gebruiksscenario’s en kan op de gedeelde kern worden getest | [Deelprojecten](docs/04-deelprojecten-en-roadmap.md) |
| 5 | **Configuratie als code (git)** in plaats van update sets | Een van de grootste ergernissen bij ServiceNow | [Architectuur](docs/03-architectuur.md#configuratie-als-code-en-upgrades) |
| 6 | **Upgradeveilig maatwerk** met automatische upgradetests | Upgrades die maatwerk breken zijn een bekende pijn | [Architectuur](docs/03-architectuur.md#principes) |
| 7 | **Open, controleerbare AI**: model naar keuze (ook lokaal), agentregister, audit van elke actie, MCP-server | Het open antwoord op Otto, Action Fabric en AI Control Tower | [Architectuur](docs/03-architectuur.md#ai-laag-en-governance) |
| 8 | **Open standaarden** (BPMN, OSCAL, OpenTelemetry, CycloneDX, SCIM) en een **open dienstenmodel** | Uitwisselbaar, geen lock-in | [Functiekaart](docs/02-product-en-functiekaart.md#ontwerpregels) |
| 9 | **Nederlandse en Europese compliance standaard meegeleverd**: Cbw/NIS2, BIO, AVG, DORA | Onderscheidend in de EU; nu moet je dat zelf inrichten | [Functiekaart](docs/02-product-en-functiekaart.md#wat-servry-beter-wil-doen-dan-servicenow) |
| 10 | **Volledig open source** | Iedereen kan dezelfde code installeren, aanpassen en delen | [Licentie en onderhoud](docs/05-businessmodel.md) |
| 11 | **Alle apps en koppelingen vrij beschikbaar** | Een beheerder kiest welke modules de installatie gebruikt | [Zelf hosten](docs/05-businessmodel.md) |
| 12 | **Migratie als product**: importtools voor ServiceNow, TOPdesk, GLPI, Zendesk en Freshdesk | Overstapkosten zijn de grootste drempel | [ITSM](projecten/itsm.md), [CSM](projecten/csm.md) |

## Documenten

| Document | Inhoud |
|---|---|
| [01 – Haalbaarheid](docs/01-haalbaarheid.md) | Gedeelde kern, bestaande systemen, migratie en onderhoud |
| [02 – Product en functiekaart](docs/02-product-en-functiekaart.md) | Visie, ontwerpregels, doelgroepen, **alle ServiceNow-functies → Servry-modules** |
| [03 – Architectuur](docs/03-architectuur.md) | Principes, platformkeuze en spike, taakbasis, datamodel, integratie, AI, hosting |
| [04 – Deelprojecten en roadmap](docs/04-deelprojecten-en-roadmap.md) | Afhankelijkheden, opleveringen en bijdragen per project |
| [05 – Gebruik en onderhoud](docs/05-businessmodel.md) | Licentie, zelf hosten, bijdragen en ondersteuning |
| [06 – Risico's en beslissingen](docs/06-risicos-en-beslissingen.md) | 14 risico's, genomen en open beslissingen, beslislog |
| [07 – Rechtenmodel](docs/07-rechtenmodel.md) | Regels als data, hoe een beslissing tot stand komt, uitleg-API, vergelijking met ServiceNow |
| [08 – Cloud native koppelingen](docs/08-cloud-native-koppelingen.md) | Kaart behoefte → CNCF-project → Servry, gebeurtenissen (CloudEvents, Strimzi, Knative), metrics, OpenTelemetry, Kubernetes |
| [09 – Doelarchitectuur en opleveringen](docs/09-doelarchitectuur-en-opleveringen.md) | Volledige doelarchitectuur, TM Forum aan de rand, de versies 1.0 (servicedesk), 2.0 (assurance en automatisering) en 3.0 (ITSM), kaart TM Forum ↔ Servry |
| [Installing on the ODA Canvas](docs/oda-canvas.md) | Servry as an ODA Component: the chart's `Component` resource, values and licence |

## Meebouwen

Wat er nog gebouwd moet worden, staat als losse taken in [`taken/`](taken/README.md). Hoe je een taak oppakt, test en oplevert (ook als AI-agent), staat in [AGENTS.md](AGENTS.md). Elke pull request wordt gereviewd voordat hij wordt gemerged.

## Projectkaarten

| Project | Status |
|---|---|
| [Core](projecten/core.md) – gedeeld platform | Werkende basis |
| [ITSM](projecten/itsm.md) – IT-servicemanagement | Gepland voor Servry 3.0 |
| [CSM](projecten/csm.md) – klantenservice | Eerste module, met werkend Case Management |
| [Sjabloon](projecten/_sjabloon.md) – voor nieuwe deelprojecten | — |

## Kernbeslissingen

| Onderwerp | Keuze | Status |
|---|---|---|
| Doel | Volledige ServiceNow-functionaliteit, open source | **Besloten** |
| Opbouw | Deelprojecten op een gedeelde kern | **Besloten** |
| Openheid | 100% open source, geen enterprise-editie | **Besloten** |
| Eerste module | Case Management (CSM); ITSM daarna op dezelfde kern | **Besloten** |
| Platform | Eigen kern: TypeScript op Node.js, SQLite nu, PostgreSQL later | **Besloten** (gebouwd) |
| Integraties | Cloud native eerst: waar Servry koppelt, standaard de CNCF-manier (CloudEvents, Strimzi, Prometheus, OpenTelemetry, Helm, ...). Servry zelf hoeft geen CNCF-project te worden | **Besloten** (eerste koppelingen gebouwd) |
| Kosten voor gebruikers | Gratis en volledig open source, ook koppelingen; geen betaalde edities | **Besloten** |
| Licentie | AGPLv3 + DCO | Voorstel |
| Bestuur | Stichting (merk, licentie) + bv (commercieel) | Voorstel |
| Naam | **Servry** — *service you own*. Deelprojecten heten Servry Core, Servry CSM, Servry ITSM enz. Zie [naamkeuze](docs/06-risicos-en-beslissingen.md#7-naam--besloten-servry) | **Besloten** (onder voorbehoud van merkonderzoek) |

## De code

Volledig open source (AGPL-3.0-or-later) en gratis. Geen externe afhankelijkheden: alleen Node.js 24 of nieuwer (de ingebouwde TypeScript-ondersteuning, SQLite, HTTP-server en testrunner).

```bash
npm install     # koppelt alleen de lokale pakketten; er wordt niets gedownload
npm run demo    # start op http://127.0.0.1:4310 met voorbeelddata in het geheugen
npm test        # voert de projecttests uit
```

`npm run dev` bewaart de data in `data/servry.db` en herstart bij wijzigingen. In de demo kies je rechtsboven een gebruiker (medewerker of klant) om te zien hoe de rechten werken. Buiten ontwikkelmodus log je in met een API-token dat een beheerder uitgeeft. De eerste beheerder maak je aan met:

```bash
node apps/server/src/cli.ts create-admin --name "Beheerder" --email beheer@example.org
```

**Cloud native:** een beheerpoort (standaard 9464) met `/healthz`, `/readyz` en Prometheus-`/metrics`; elke wijziging als CloudEvent naar een broker (Knative, Argo Events, Dapr) of naar Kafka via de Strimzi Kafka Bridge, met `SERVRY_EVENTS_SINK`; OpenTelemetry (traces, metrics en logs via OTLP/HTTP) met de standaard `OTEL_*`-variabelen, en logregels als JSON met `trace_id`; een [`Containerfile`](Containerfile) en een Helm-chart in [`deploy/helm/servry`](deploy/helm/servry). Zie [08 – Cloud native koppelingen](docs/08-cloud-native-koppelingen.md).

### Modules: elk een los project

| Pakket | Wat | Kan een eigen repository worden |
|---|---|---|
| [`packages/core`](packages/core) | Datamodel als metadata, opslag, **rechtenmodel**, SLA-motor (kantooruren, tijdzones, feestdagen, pauzeren), records met audit-tijdlijn, HTTP-API, CloudEvents-outbox, Prometheus-metrics, OpenTelemetry (tracing, OTLP-export, logging) | Ja: de basis voor elke module |
| [`packages/case-management`](packages/case-management) | Accounts (met hiërarchie), contactpersonen, contracten, zaken, reacties en interne notities, SLA per contract, klantportaal-rechten | Ja |
| [`packages/crm-connectors`](packages/crm-connectors) | Koppeling met externe CRM's: ophalen via elke JSON/REST-API of laten aanleveren via een webhook. Het SLA-niveau uit het CRM wordt een contract, zodat Servry de deadlines berekent | Ja |
| [`packages/tmf-api`](packages/tmf-api) | TM Forum Open APIs as a translation layer over Servry records, under the same permissions as the REST API: TMF621 Trouble Ticket v5 on cases | Yes |
| [`apps/server`](apps/server) | Stelt het platform samen uit de modules en start de server, de beheerpoort en de aflevering van gebeurtenissen; beheeropdracht `create-admin` | — |
| [`deploy/helm/servry`](deploy/helm/servry) | Helm-chart: probes, beveiligde pod, volume, ServiceMonitor en alerts (Prometheus Operator), gebeurtenissen naar Knative of Strimzi, OpenTelemetry naar een Collector | — |
| [`apps/web`](apps/web) | Eenvoudige web-UI in plain JavaScript (Nederlands): zaken, gesprek, tijdlijn, SLA, rechtenuitleg | — |

Een module levert tabellen, rechtenregels, hooks (bedrijfslogica), afgeleide gebruikerseigenschappen, API-routes, metrics en voorbeelddata. Een nieuwe module (ITSM, HR, buitendienst) volgt hetzelfde patroon; zie [`packages/case-management/src/index.ts`](packages/case-management/src/index.ts).

### Wat Case Management nu kan

- Zaken met automatische nummering, prioriteit, categorie, kanaal, groep en behandelaar.
- **SLA per contract**: het contract van het account (of van het hoofdaccount, als dat onderliggende accounts dekt) bepaalt het SLA-beleid; zonder contract geldt het standaardbeleid. Reactie- en oplosdeadline in werktijd; "wacht op klant" pauzeert de oplos-SLA en een reactie van de klant hervat hem.
- Reacties (zichtbaar voor de klant) en interne notities; de eerste reactie van een medewerker telt als eerste respons.
- Bedrijfsregels: oplossing verplicht bij oplossen, behandelaar moet lid zijn van de groep, klanten kunnen een opgeloste zaak alleen sluiten of heropenen, gesloten zaken zijn op slot behalve voor casemanagers.
- Rechten per rol: agents zien alles behalve vertrouwelijke zaken van andere groepen; klanten zien alleen hun eigen zaken zonder interne velden; klantbeheerders zien alle zaken van hun account en dochteraccounts en beheren hun eigen contactpersonen.

### Bewust nog niet gebouwd

E-mail in en uit, kennisbank, rapportages, notificaties, single sign-on (OIDC via Keycloak of Dex), PostgreSQL-adapter (met CloudNativePG), OTLP over gRPC, een NATS-afnemer, meertaligheid en een beheer-UI voor rechtenregels. De volledige tekst van de AGPL-licentie moet nog in [`LICENSE`](LICENSE) worden gezet.
