# 06 – Risico's en open beslissingen

## Risico's

| # | Risico | Kans | Impact | Mitigatie |
|---|---|---|---|---|
| 1 | **Te veel tegelijk:** de breedte versnippert team en geld | Hoog | Hoog | Deelprojecten met een eigen go/no-go; een project start pas met validatie en financiering; maximaal 2 nieuwe projecten tegelijk in jaar 1–2 |
| 2 | **ServiceNow is een bewegend doel** (Otto, Action Fabric, RaptorDB, ...) | Hoog | Middel | Richten op de functies die klanten echt gebruiken (80/20, gemeten in interviews), niet op elke SKU; open standaarden (MCP) in plaats van nabouwen |
| 3 | **Afhankelijk van Frappe Technologies** (koers, PostgreSQL-ondersteuning, interface) | Middel | Hoog | Spike met harde criteria; MIT-licentie maakt forken mogelijk; actief bijdragen upstream; fork-scenario uitgewerkt; een eigen kern als terugvaloptie |
| 4 | **Een gedeelde taakbasis blijkt lastig** op het gekozen platform | Middel | Hoog | Hard spikecriterium; TaakIndex-ontwerp (zie [architectuur](03-architectuur.md#modulaire-opbouw)) |
| 5 | **Kopers mijden risico**; lange verkooptrajecten en aanbestedingen | Hoog | Hoog | Beginnen met design partners en MSP's; CSM richt zich op de private sector; referenties per project |
| 6 | **Financiering op schaal** (orde €10–15 mln over 5 jaar) | Hoog | Hoog | Per project financieren (seed + startklanten + consortia); tempo laten meebewegen; partners projecten laten trekken |
| 7 | **Kwaliteit en licenties van geïntegreerde componenten** veranderen | Middel | Middel | Licentiecontrole in fase 0 en per release; alleen OSI; integreren via vaste contracten, zodat een component te vervangen is |
| 8 | **Gratis open-source-concurrenten per domein** (GLPI, Zammad, Chatwoot, ...) | Middel | Middel | Onderscheiden op één platform (alles hangt samen), interface, AI, NL-compliance en migratie; waar mogelijk integreren of samenwerken |
| 9 | **AI-kwaliteit en -kosten** | Middel | Middel | Altijd een mens die bevestigt; evaluatie per instantie; kleine en lokale modellen; kostenlimieten |
| 10 | **Compliance-last** (ISO 27001, BIO, AVG, EU AI Act, DORA voor financiële klanten) | Hoog | Middel | Vroeg plannen; compliance-content als open OSCAL; certificering voor Servry Cloud |
| 11 | **Wantrouwen over de licentie** (na HashiCorp, Elastic, Redis) | Laag | Hoog | AGPLv3, DCO, merk bij de stichting, geen enterprise-editie |
| 12 | **Cbw- of DORA-sjablonen zijn juridisch onjuist** | Laag | Hoog | Laten toetsen door juristen of op basis van NCSC/toezichthouder; de klant blijft verantwoordelijk |
| 13 | **Merknaam botst** (Servry lijkt op Servy, een restaurant-app; ServiceNow bewaakt namen met "Now") | Middel | Laag | Geen "Now" in namen; merkonderzoek bij EUIPO, BOIP en USPTO in fase 0; domeinen en accounts vastleggen |
| 14 | **Afhankelijk van één initiatiefnemer** | Middel | Hoog | Vroeg een medeoprichter of kernteam; alles documenteren in de repository |

## Genomen beslissingen

| Datum | Beslissing | Toelichting |
|---|---|---|
| 2026-12-02 | Doel: **de volledige functionaliteit van ServiceNow als open source** | Besluit van de initiatiefnemer |
| 2026-12-02 | **Opdelen in deelprojecten** op een gedeelde kern (bijv. een CSM-project) | Besluit van de initiatiefnemer |
| 2026-12-02 | **100% open source, geen gesloten enterprise-editie** | Volgt uit het doel; zie [businessmodel](05-businessmodel.md) |

## Open beslissingen voor de initiatiefnemer

### 1. Ambitie en rol
- **A.** Startup met externe financiering (past het best bij de volledige breedte)
- **B.** Bootstrapped bedrijf (diensten + hosting financieren de ontwikkeling; trager)
- **C.** Community- of stichtingsproject met partners en publieke financiering

### 2. Tijd en budget voor fase 0
Hoeveel uur per week en hoeveel eigen budget is er de komende drie maanden beschikbaar?

### 3. Eerste app-project — *besloten: B (Case Management)*
- **A.** ITSM (vlaggenschip, Cbw-meewind, publieke en middenmarkt)
- **B.** CSM / Case Management (private B2B, snellere verkoop) ← *gekozen door de initiatiefnemer*
- **C.** Beide tegelijk vanaf de start (vraagt meer budget in jaar 1)

### 4. Platform — *besloten: B (eigen kern)*
- **A.** Frappe Framework, na een geslaagde spike
- **B.** Eigen kern in TypeScript ← *gekozen: rechten zijn het speerpunt en de basis bleek snel te bouwen (zie [03 – Architectuur](03-architectuur.md#platformkeuze-frappe-of-eigen-kern))*

### 5. Licentie
- **A.** AGPLv3 voor alle apps ← *voorstel*
- **B.** Apache 2.0 (maximale adoptie, minder bescherming tegen gesloten SaaS-varianten)

### 6. Bestuur
- **A.** Stichting (merk, licentiegarantie) + bv (commercieel) ← *voorstel*
- **B.** Alleen een bv, met een stichting later
- **C.** Aansluiten bij een bestaande foundation (bijv. Linux Foundation Europe of de Eclipse Foundation)

### 7. Naam — *besloten: Servry*
**Servry** — *service you own*. Afgeleid van het Engelse *servery*: de balie waar je geholpen wordt (de werktitel was het Nederlandse "Balie"). Internationaal uit te spreken, kort, en als verzonnen woord sterk als merk.

- **Woordgrap in de slogan, niet in de naam.** *NOW → OWN*: dezelfde letters als in ServiceNow, maar dan van jou (open source, eigen data, geen lock-in). In de slogan is "own" gewoon beschrijvend en loopt het geen merkrisico.
- **Deelprojecten:** Servry Core, Servry CSM (eerste module: Case Management), Servry ITSM, Servry Connect (koppelingen), later Servry Field, Servry HR, enzovoort.
- **Technisch:** pakketten `@servry/*`, omgevingsvariabelen `SERVRY_*`, Helm-chart `servry`, CloudEvents-types `io.servry.*`.

Afgevallen:

| Naam | Waarom niet |
|---|---|
| NowService, ServiceOwn, ServiceLater | ServiceNow heeft "SERVICENOW", "SERVICE NOW" en "NOW" als merk en tekent bezwaar aan tegen namen met "Now" erin (o.a. PlatformNow, SmartBen Now). Een omdraaiing of anagram in dezelfde markt geeft een groot risico op verwarring. |
| LibreService | Te dicht bij Libredesk, een bestaande open source helpdesk met SLA's |
| ServiceCommons | Beschrijvend en daardoor lastig als merk te beschermen |
| Pursera | Naam op GitHub bezet |
| Bestaande woorden (Purser, Bosun, Steward, Halyard, ...) | Overal al in gebruik (GitHub, npm, domeinen) |

Getoetst op 2 december 2026: GitHub-naam `servry`, npm-pakket `servry`, `servry.org` en `servry.io` waren vrij; er is geen software met de naam Servry gevonden. **Nog te doen in fase 0:** merkonderzoek bij EUIPO, BOIP (Benelux) en USPTO in klasse 9 en 42 door een merkenbureau, daarna domeinen, GitHub-organisatie en npm-scope vastleggen en het merk registreren.

### 8. Integraties — *besloten: cloud native eerst*
Servry zelf hoeft geen CNCF-project te worden. Waar Servry iets koppelt (streaming, database, monitoring, inloggen), ondersteunt het standaard de cloud native manier: open standaarden en CNCF-projecten, zoals CloudEvents, Strimzi, Knative, Prometheus, Helm, CloudNativePG, Keycloak/Dex en OpenTelemetry. Waar geen CNCF-project bestaat (bijv. CRM's), koppelt Servry via de gangbare open standaard. Zie [08 – Cloud native koppelingen](08-cloud-native-koppelingen.md).

Observability valt hier ook onder: naast Prometheus-`/metrics` ondersteunt Servry standaard OpenTelemetry. Traces, metrics en logs gaan via OTLP/HTTP, met de `OTEL_*`-variabelen uit de specificatie, en CloudEvents dragen een `traceparent`. Zo werkt het direct met een OpenTelemetry Collector en de Operator.

### 9. TM Forum — *besloten: aan de rand*
Servry wordt niet volledig TM Forum-gebaseerd, maar werkt wel herkenbaar voor telecomorganisaties:

- **TM Forum Open API's (Apache 2.0) als API-rand.** Elke TMF-resource is een vertaling van een Servry-tabel en gaat door hetzelfde rechtenmodel. Eerst TMF621 Trouble Ticket op de zaken, met TMF632/629 (Party, Customer), TMF651 (Agreement) en TMF688 (meldingen).
- **Eigen kern en datamodel.** SID en eTOM worden niet ingebouwd; de documentatie krijgt een kaart ernaartoe.
- **ODA-component.** Servry is te installeren als ODA-component op de ODA Canvas; de gewone Helm-chart blijft de standaard.
- **Certificering later**, als gebruikers erom vragen (vraagt lidmaatschap van TM Forum).

Afgevallen: *volledig TM Forum* (SID als intern model; te groot, maakt de kern traag en moeilijk te begrijpen voor niet-telco-klanten) en *geen TM Forum* (dan past Servry minder makkelijk in telco-landschappen). Zie [09 – Doelarchitectuur en opleveringen](09-doelarchitectuur-en-opleveringen.md).

### 10. Database — *besloten: eenvoudig én met connector*
- **Eenvoudig:** Servry levert zelf PostgreSQL mee (Compose-container, of in Kubernetes via CloudNativePG). Geen databasekeuzes nodig.
- **Met connector:** met een korte setup (`servry setup`) kies je een bestaande database uit een ondersteunde familie: PostgreSQL (ook YugabyteDB) of MySQL (ook MariaDB, Vitess, TiDB).
- **Alleen SQL-databases**, omdat het rechtenmodel regels naar SQL-filters vertaalt. Een connector is pas ondersteund als de volledige testsuite ertegen slaagt.
- **Nog open:** eigen protocolimplementatie of per connector één driver (`pg`, `mysql2`). Zie [09](09-doelarchitectuur-en-opleveringen.md#database-eenvoudig-of-met-connector).

### 11. NoSQL — *besloten: alleen als aanvulling*
De SQL-database (zie [beslissing 10](#10-database--besloten-eenvoudig-én-met-connector)) is altijd de **bron van waarheid**. NoSQL-stores zijn welkom als aanvulling: ze krijgen een kopie van de gegevens via de CloudEvents die Servry al uitstuurt, en zijn altijd opnieuw op te bouwen uit de database.

- **Waarom geen NoSQL als standaard:** het rechtenmodel vertaalt elke regel naar een SQL-filter (lijsten, aantallen en paginering worden in de database gefilterd); de gegevens zijn sterk relationeel (zaak → account → contract → SLA, groepen, accounthiërarchie); een wijziging en de bijbehorende gebeurtenis moeten in één transactie worden opgeslagen; en de bekendste documentdatabase (MongoDB) valt onder de SSPL, die niet door OSI is goedgekeurd.
- **Wat NoSQL meestal biedt, zit al in SQL:** een flexibel schema via tabellen als data en JSON-kolommen; horizontaal schalen via gedistribueerde SQL (Vitess, TiDB, YugabyteDB).
- **Waar NoSQL past:** zoeken in alle tekst (bijv. OpenSearch), rapportages over grote aantallen (bijv. ClickHouse), cache (bijv. Valkey) en het verder verspreiden van gebeurtenissen (Kafka via Strimzi).
- **Rechten blijven gelden:** wat uit een aanvullende store komt (bijv. een zoekresultaat), gaat bij het openen opnieuw door het rechtenmodel.

## Beslislog

| Datum | Beslissing | Door | Toelichting |
|---|---|---|---|
| 2026-12-02 | Eerste plan: afgebakende service desk voor de middenmarkt | — | Vervangen |
| 2026-12-02 | Volledige ServiceNow-breedte, opgedeeld in deelprojecten, 100% open source | Initiatiefnemer | Huidige koers |
| 2026-12-02 | Direct bouwen; Case Management als eerste module; alles gratis en open source, ook CRM-koppelingen | Initiatiefnemer | Eerste versie gebouwd |
| 2026-12-02 | Eigen kern in plaats van Frappe, met een modern rechtenmodel (regels als data, SQL + recordcontrole uit één regel) | Initiatiefnemer + bouwer | Zie [07 – Rechtenmodel](07-rechtenmodel.md) |
| 2026-12-02 | Integraties cloud native eerst (CNCF waar mogelijk); Servry zelf geen CNCF-project | Initiatiefnemer | Gebouwd: CloudEvents-outbox, Strimzi Kafka Bridge, Prometheus-metrics, Helm-chart. Zie [08](08-cloud-native-koppelingen.md) |
| 2026-12-02 | Naam: **Servry** — *service you own*; geen "Now" in de naam vanwege de merken van ServiceNow | Initiatiefnemer | Merkonderzoek in fase 0. Zie [beslissing 7](#7-naam--besloten-servry) |
| 2026-12-03 | Observability standaard via OpenTelemetry (OTLP/HTTP, `OTEL_*`-variabelen, W3C Trace Context), naast Prometheus; zonder npm-afhankelijkheden | Initiatiefnemer + bouwer | Gebouwd: traces, metrics en logs via OTLP, `traceparent` in CloudEvents, JSON-logs. Nog niet: gRPC, baggage. Zie [08](08-cloud-native-koppelingen.md#observability-opentelemetry) |
| 2026-12-03 | **TM Forum aan de rand**: Open API's als vertaallaag (eerst TMF621 op zaken), eigen kern, ODA-component | Initiatiefnemer | Zie [beslissing 9](#9-tm-forum--besloten-aan-de-rand) en [09](09-doelarchitectuur-en-opleveringen.md) |
| 2026-12-03 | **Drie grote opleveringen** in plaats van veel kleine stappen: 1.0 servicedesk, 2.0 assurance en automatisering, 3.0 ITSM; mijlpalen als pre-releases. Servry wordt beschreven als open source product dat iedereen vrij kan gebruiken | Initiatiefnemer | Zie [09](09-doelarchitectuur-en-opleveringen.md#opleveringen) |
| 2026-12-03 | **Database eenvoudig én met connector**: meegeleverde PostgreSQL, of via `servry setup` een connector voor de PostgreSQL- of MySQL-familie; SQLite alleen om te proberen | Initiatiefnemer | Zie [beslissing 10](#10-database--besloten-eenvoudig-én-met-connector) |
| 2026-12-03 | **NoSQL alleen als aanvulling**: SQL-database is de bron van waarheid; zoeken, analyse en cache krijgen een kopie via de CloudEvents | Initiatiefnemer | Zie [beslissing 11](#11-nosql--besloten-alleen-als-aanvulling) |
| 2026-12-05 | **Release policy**: SemVer with one version for all packages (lockstep); a release is a tag `vX.Y.Z` on `main` after a release pull request; change files per pull request bundled into `CHANGELOG.md`; signed image and Helm chart on ghcr.io; numbered migrations with a registry and an upgrade test as release gate; security fixes for the previous minor for 3 months and the previous major for 6 months | Initiatiefnemer | Built in [T28](../taken/T28-release-pipeline.md) and [T29](../taken/T29-migration-registry.md). Each release needs the project owner's go-ahead; the reviewer may ship a security-only patch and reports it straight away |
