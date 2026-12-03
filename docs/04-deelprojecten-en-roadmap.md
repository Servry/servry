# 04 – Deelprojecten en roadmap

## Aanpak: een gedeelde kern met losse deelprojecten

Servry wordt geen enkel groot programma, maar een **familie van deelprojecten** op één gedeelde kern ([Servry Core](../projecten/core.md)).

- **Elk deelproject is zelfstandig:** een eigen repository en app, een eigen team, een eigen discovery en go/no-go, en een eigen v1.0.
- **Alles deelt één datamodel.** Een klantzaak (CSM) kan een probleem (ITSM) of werkorder (Field) worden; alle werkitems delen SLA's, toewijzing en de CMDB.
- **Een project start pas als het gefinancierd en gevalideerd is.** Zo groeit de breedte stap voor stap, zonder dat alles tegelijk betaald hoeft te worden.
- **Projecten kunnen ook door partners of de community worden getrokken.** Een integrator met buitendienstklanten kan bijvoorbeeld Servry Field leiden.

Nieuw project? Gebruik het [sjabloon](../projecten/_sjabloon.md).

## Overzicht deelprojecten

| # | Project | ServiceNow-equivalent | Functiekaart | Afhankelijk van | Team | Tot v1.0 | Start (indicatief) | Projectkaart |
|---|---|---|---|---|---|---|---|---|
| 0 | **Core** | Now Platform | A (basis), B (CMDB-basis) | — | 3–4 (blijvend) | ~12 mnd | 2027-Q2 | [core.md](../projecten/core.md) |
| 1 | **ITSM** | ITSM | C (ITSM), D (Cbw) | Core | 4–6 | ~12 mnd | 2027-Q2 | [itsm.md](../projecten/itsm.md) |
| 2 | **CSM** | Customer Service Management | F (CSM) | Core v0.5 | 4–5 | ~10 mnd | 2027-Q4 | [csm.md](../projecten/csm.md) |
| 3 | **Studio & Connect** | App Engine, Integration Hub, MID Server, RPA | A | Core v1.0 | 3–4 | ~12 mnd | 2028-Q1 | — |
| 4 | **CMDB & ITOM** | Discovery, Service Mapping, Event Mgmt, Orchestration | B, C | Core v1.0, Connect | 4–6 | ~12 mnd | 2028-Q2 | — |
| 5 | **Assets** | HAM, SAM, EAM | B | Core, CMDB & ITOM | 3–4 | ~9 mnd | 2028-Q2 | — |
| 6 | **HR & Employee Center** | HR Service Delivery, Employee Center | E | Core v1.0 | 3–5 | ~10 mnd | 2028-Q2 | — |
| 7 | **Field** | Field Service Management | F (Field) | CSM | 3–5 | ~10 mnd | 2028-Q3 | — |
| 8 | **Inzicht** | Performance Analytics, RaptorDB, Process Mining, Data Fabric | A | Core | 2–4 | Doorlopend | 2028 | — |
| 9 | **GRC** | IRM (beleid, risico, audit, TPRM, BCM/DORA, privacy) | D | Core, Assets | 4–5 | ~12 mnd | 2029-Q1 | — |
| 10 | **SecOps** | Security Incident/Vulnerability Response, Threat Intel | D | CMDB & ITOM | 4–5 | ~12 mnd | 2029-Q1 | — |
| 11 | **Portfolio** | SPM/PPM | C | Core | ~3 | ~9 mnd | 2029 | — |
| 12 | **Workplace & Legal** | Workplace / Legal Service Delivery | E | Core, HR | ~3 | ~9 mnd | 2029 | — |
| 13 | **Later** | Identity (Veza), exposure (Armis), Sales/CPQ, Inkoop, ESG, sectorpakketten | D, F, G | Diverse | Partners/community | — | 2030+ | — |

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

## Volgorde: advies

*Bijgewerkt 3 december 2026: de bouw volgt de opleveringen uit [09 – Doelarchitectuur en opleveringen](09-doelarchitectuur-en-opleveringen.md): 1.0 servicedesk, 2.0 assurance en automatisering, 3.0 ITSM. Case Management is de eerste module ([beslissing 3](06-risicos-en-beslissingen.md#3-eerste-app-project--besloten-b-case-management)); de tabel hieronder blijft de indeling in projecten en teams.*

1. **Core + ITSM samen als eerste.** ITSM is het hart van ServiceNow en dwingt Core om de belangrijkste onderdelen goed te maken. De Cbw-meldplicht geeft meewind.
2. **CSM als tweede, parallel vanaf Core v0.5 (~maand 7).** Een andere markt (private B2B, snellere verkoop), veel hergebruik van Frappe Helpdesk en Frappe CRM, en een bewijs dat Core echt door meerdere apps te gebruiken is.
3. **Daarna drie sporen in jaar 2:**
   - IT-operations: Studio & Connect → CMDB & ITOM → Assets
   - Medewerkers: HR & Employee Center
   - Klanten: Field (na CSM)
4. **Jaar 3:** GRC en SecOps (beveiliging en risico), Portfolio, Workplace & Legal.
5. **Jaar 4+:** de rest, bij voorkeur door partners en de community.

*Alternatief: met **CSM** beginnen in plaats van ITSM. Voordelen: snellere B2B-verkoop en meer hergebruik. Nadeel: het "open ServiceNow"-verhaal is minder sterk zonder ITSM. Zie [beslissing 3](06-risicos-en-beslissingen.md#3-eerste-app-project--besloten-b-case-management).*

```mermaid
gantt
  dateFormat  YYYY-MM-DD
  title Servry – deelprojecten (indicatief)
  section Start
  Fase 0 – validatie & spike        :f0, 2027-01-04, 12w
  section Jaar 1
  Core v1.0                         :core, after f0, 52w
  ITSM v1.0                         :itsm, after f0, 52w
  CSM v1.0                          :csm, 2027-10-01, 44w
  section Jaar 2
  Studio & Connect                  :studio, 2028-01-03, 52w
  CMDB & ITOM                       :itom, 2028-04-03, 52w
  Assets                            :assets, 2028-04-03, 39w
  HR & Employee Center              :hr, 2028-04-03, 44w
  Field                             :field, 2028-08-01, 44w
  section Jaar 3
  GRC                               :grc, 2029-01-08, 52w
  SecOps                            :secops, 2029-04-02, 52w
  Portfolio                         :ppm, 2029-04-02, 39w
  Workplace & Legal                 :wl, 2029-06-04, 39w
```

## Fase 0 – Validatie en technische spike (maand 1–3)

| Activiteit | Resultaat |
|---|---|
| 25–30 interviews: ~15 ITSM (waarvan ≥ 5 ServiceNow-klanten), ~10 CSM (B2B-serviceafdelingen), ~5 partners/MSP's | Pijnpunten, gebruikte ServiceNow-modules (voor de 80/20-volgorde), betalingsbereidheid |
| **Technische spike Frappe of eigen kern** (4 weken) | Beslisnotitie op basis van de [spikecriteria](03-architectuur.md#spikecriteria) |
| Licentiecontrole van alle bouwstenen in de functiekaart | Lijst met goedgekeurde componenten (alleen OSI) |
| Governance opzetten: stichting + bv, naam, merk | Statuten-schets, merkonderzoek (BOIP/EUIPO) |
| Design partners werven | Intentieverklaringen voor ITSM en CSM |
| Financiering voor Core + ITSM (en CSM) | Toezeggingen of termsheet |

### Go/no-go aan het eind van fase 0

- [ ] Platformkeuze gemaakt, alle harde spikecriteria gehaald (Frappe óf eigen kern)
- [ ] **≥ 3 design partners voor ITSM** en **≥ 2 pilotkandidaten voor CSM** met een intentieverklaring
- [ ] **≥ 60%** van de geïnterviewden noemt prijs, complexiteit of lock-in als top-3-probleem
- [ ] **≥ 5 organisaties** bevestigen betalingsbereidheid (cloud of ondersteuning)
- [ ] **≥ 1 implementatiepartner of MSP** wil meedoen
- [ ] Financiering voor Core + ITSM voor 12 maanden is rond

## Regels voor een nieuw deelproject

Een project start pas als:

1. De **discovery** is gedaan en de go/no-go van het [sjabloon](../projecten/_sjabloon.md) gehaald is
2. **Team en budget tot v1.0** geregeld zijn (kernteam, partner of financierende klanten)
3. De **Core-impact** is beoordeeld door de architectuurraad
4. Er een **trekker** is die verantwoordelijk is voor de v1.0

## Programmasturing

| Onderdeel | Afspraak |
|---|---|
| **Stichting Servry** | Beheert het merk, garandeert de open-source-licentie, heeft een roadmapraad met klanten en partners |
| **Architectuurraad** | Core-maintainers + één vertegenwoordiger per project; beslist over taakbasis, datamodel en Core-wijzigingen |
| **Release train** | Core: twee releases per jaar, één LTS per jaar (drie jaar ondersteuning). Projecten releasen zelfstandig, maar certificeren tegen een Core-release |
| **Servry Suite** | Eén keer per jaar een gebundelde release met alle stabiele apps, samen getest |
| **Gedeelde voorzieningen** | CI, ontwerpsysteem, documentatiesite, vertaalplatform (bijv. Weblate, GPLv3), beveiligingsscans |
| **Dekkingsmeting** | Per release bijhouden hoeveel van de functiekaart beschikbaar is |

## Team en budget (ruwe schatting)

| Periode | Actieve projecten | Team (FTE) | Kosten per jaar (indicatief) |
|---|---|---|---|
| Fase 0 (3 mnd) | — | 2–3 | < €100k |
| Jaar 1 | Core, ITSM, CSM (vanaf Q4) | 10–14 | €1,2–1,6 mln |
| Jaar 2 | + Studio, ITOM, Assets, HR, Field | 25–30 | €2,5–3,2 mln |
| Jaar 3 | + GRC, SecOps, Portfolio, Workplace & Legal | 35–45 (deels partners) | €3,5–4,5 mln |
| Jaar 4+ | Afhankelijk van omzet en partners | — | — |

*Uitgangspunt: ~€90–110k per FTE per jaar all-in plus 15–20% overhead. **Per deelproject tot v1.0 ruwweg €0,4–0,8 mln.** Omdat elk project een eigen go/no-go heeft, kan het tempo meebewegen met financiering en omzet. Projecten die partners trekken, kosten het kernteam weinig.*
