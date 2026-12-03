# 04 – Deelprojecten en roadmap

## Aanpak: een gedeelde kern met losse deelprojecten

De modules van Servry delen [Servry Core](../projecten/core.md). Een klantzaak, incident of werkorder kan daardoor naar dezelfde contactpersoon of dienst verwijzen. Voor elke module beschrijft een projectkaart de werkstromen, afhankelijkheden en vragen voor bijdragers.

Nieuw project? Gebruik het [sjabloon](../projecten/_sjabloon.md).

## Overzicht deelprojecten

| # | Project | ServiceNow-equivalent | Functiekaart | Afhankelijk van | Projectkaart |
|---|---|---|---|---|---|
| 0 | **Core** | Now Platform | A (basis), B (CMDB-basis) | — | [core.md](../projecten/core.md) |
| 1 | **ITSM** | ITSM | C (ITSM), D (Cbw) | Core | [itsm.md](../projecten/itsm.md) |
| 2 | **CSM** | Customer Service Management | F (CSM) | Core v0.5 | [csm.md](../projecten/csm.md) |
| 3 | **Studio & Connect** | App Engine, Integration Hub, MID Server, RPA | A | Core v1.0 | — |
| 4 | **CMDB & ITOM** | Discovery, Service Mapping, Event Mgmt, Orchestration | B, C | Core v1.0, Connect | — |
| 5 | **Assets** | HAM, SAM, EAM | B | Core, CMDB & ITOM | — |
| 6 | **HR & Employee Center** | HR Service Delivery, Employee Center | E | Core v1.0 | — |
| 7 | **Field** | Field Service Management | F (Field) | CSM | — |
| 8 | **Inzicht** | Performance Analytics, RaptorDB, Process Mining, Data Fabric | A | Core | — |
| 9 | **GRC** | IRM (beleid, risico, audit, TPRM, BCM/DORA, privacy) | D | Core, Assets | — |
| 10 | **SecOps** | Security Incident/Vulnerability Response, Threat Intel | D | CMDB & ITOM | — |
| 11 | **Portfolio** | SPM/PPM | C | Core | — |
| 12 | **Workplace & Legal** | Workplace / Legal Service Delivery | E | Core, HR | — |
| 13 | **Later** | Identity (Veza), exposure (Armis), Sales/CPQ, Inkoop, ESG, sectorpakketten | D, F, G | Diverse | — |

*"Functiekaart" verwijst naar de secties in [02 – Product en functiekaart](02-product-en-functiekaart.md#functiekaart-servicenow--servry).*

## Afhankelijkheden

```mermaid
flowchart TD
  Core[0 Core] --> ITSM[1 ITSM]
  Core --> CSM[2 CSM]
  Core --> Studio[3 Studio & Connect]
  Core --> HR[6 HR & Employee Center]
  Core --> Inzicht[8 Inzicht]
  Core --> Portfolio[11 Portfolio]
  Studio --> ITOM[4 CMDB & ITOM]
  ITSM --> ITOM
  ITOM --> Assets[5 Assets]
  ITOM --> SecOps[10 SecOps]
  ITOM -. proactieve service .-> CSM
  CSM --> Field[7 Field]
  Assets --> GRC[9 GRC]
  HR --> WL[12 Workplace & Legal]
  SecOps --> Later[13 Identity / Exposure / ...]
  GRC --> Later
```

## Opleveringen

| Versie | Wat iemand ermee kan doen |
|---|---|
| 1.0 – servicedesk | Zelf een servicedesk installeren en zaken afhandelen met contracten, SLA’s en dezelfde rechten via de werkplek en de API. Case Management is de eerste module. |
| 2.0 – assurance en automatisering | Van een alarm naar de getroffen dienst en de bijbehorende zaken gaan. Beheerders kunnen een goedkeuringsflow inrichten. |
| 3.0 – ITSM | Incidenten, problemen, wijzigingen en verzoeken op hetzelfde platform behandelen. |

De [doelarchitectuur](09-doelarchitectuur-en-opleveringen.md#opleveringen) bevat de mijlpalen en acceptatiecriteria. De [takenlijst](../taken/README.md) laat zien welke onderdelen van 1.0 nu uitvoerbaar zijn.

## De eerste versie beproeven

1. Start de [demo](../README.md#de-code). Maak als contactpersoon een zaak en bekijk welke velden zichtbaar zijn. Open dezelfde zaak als behandelaar en controleer de tijdlijn en de SLA.
2. Leg bij een afwijking in een issue de versie, de rol, de stappen en het verwachte resultaat vast. Gebruik fictieve gegevens zodat anderen de situatie kunnen herhalen.
3. Probeer bij een pre-release ook de installatie vanaf de documentatie. Noteer ontbrekende stappen en koppel je bevindingen aan de betreffende mijlpaal.

## Bijdragen aan een deelproject

Gebruik de [projectkaart](../projecten/_sjabloon.md) om een werkstroom, de benodigde Core-functies en een toetsbaar resultaat te beschrijven. Iemand met domeinkennis kan bijvoorbeeld een SLA-scenario uitschrijven. Ontwikkelaars kunnen het scenario omzetten in een test en beheerders kunnen het na een upgrade herhalen.

Stem wijzigingen aan het gedeelde datamodel en de taakbasis af met de betrokken modules. Zo kan een uitbreiding voor buitendienst ook met bestaande zaken en rechten worden getest. Volg voor implementatie en review de [werkafspraken](../AGENTS.md). De [beslislog](06-risicos-en-beslissingen.md) houdt de voorstellen voor bestuur en organisatie bij.

## Onderhoud over modules heen

De [Core-projectkaart](../projecten/core.md#stabiliteitsafspraken-met-de-app-projecten) beschrijft de voorgestelde releasecyclus, langdurige ondersteuning en afstemming tussen modulebeheerders. Gedeelde tests moeten aantonen welke combinaties van Core en modules samen werken. Bij een release kunnen bijdragers ook de functiekaart, vertalingen en installatie-instructies controleren.
