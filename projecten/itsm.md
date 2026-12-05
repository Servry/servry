# Deelproject: Servry ITSM (IT-servicemanagement)

| | |
|---|---|
| **Status** | Gepland voor Servry 3.0, na Case Management en assurance |
| **ServiceNow-equivalent** | IT Service Management (ITSM) |
| **Afhankelijk van** | [Servry Core](core.md); wordt er samen mee gebouwd |
| **Leidt naar** | Servry CMDB & ITOM, Servry Assets, Servry SecOps |
| **Team** | 1 product owner, 3–4 ontwikkelaars, 1 ontwerper, plus het Core-team |

## In één zin

**Open-source IT-servicemanagement op Servry Core.** De module verbindt incidenten, problemen en wijzigingen met de betrokken diensten en biedt ondersteuning voor Cbw-meldingen.

## Waarom deze module

- ITSM is ServiceNow's kernproduct en de toegangspoort tot de rest (CMDB, ITOM, SecOps).
- **Meewind:** de Cyberbeveiligingswet geldt sinds 15 augustus 2026, met meldtermijnen van 24 uur, 72 uur en een maand.
- **Grote, bekende doelgroep:** organisaties die TOPdesk, GLPI, Freshservice of een te dure ServiceNow-licentie gebruiken.
- Dwingt Core om de belangrijkste onderdelen goed te maken (taakbasis, SLA, CMDB, portaal, AI).

## Doelgroep

Voorbeelden zijn gemeenten, onderwijsinstellingen, zorgorganisaties, woningcorporaties, bedrijven en MSP’s die een servicedesk beheren.

| Persona | Wil |
|---|---|
| Servicedeskmedewerker | Snel tickets afhandelen, minder handwerk |
| IT-manager / teamlead | Grip op SLA's en kosten, eenvoudig aanpassen zonder consultants |
| Medewerker (eindgebruiker) | Snel geholpen, de status kunnen zien |
| CISO / security officer | De Cbw-meldplicht aantoonbaar halen |

## MVP-scope (v1.0)

| # | Functie | Toelichting |
|---|---|---|
| 1 | **Incidenten en serviceverzoeken** | Prioriteit, categorie, toewijzing, statussen, notities, tijdlijn (taakbasis uit Core) |
| 2 | **Probleem- en changemanagement** | Problemen aan incidenten koppelen, change-aanvragen met risicobeoordeling en goedkeuring (CAB), changekalender |
| 3 | **Major incident** | Aparte flow met communicatieplan en statuspagina |
| 4 | **SLA's** | Uit Core, met ITSM-standaardbeleid |
| 5 | **Kanalen** | E-mail in en uit (IMAP/Microsoft Graph), selfserviceportaal |
| 6 | **Servicecatalogus** | Verzoekformulieren en goedkeuringen (Flow uit Core) |
| 7 | **Kennisbank en CMDB** | Uit Core; tickets koppelen aan CI's en artikelen |
| 8 | **AI v1** | Classificatie en routering, samenvatting, antwoordsuggestie, dubbele tickets herkennen. Alleen voorstellen, met audit |
| 9 | **Cbw-incidentmodule** | Incident markeren als significant; klokken voor 24 uur, 72 uur en een maand; sjablonen; export voor mijn.ncsc.nl; bewijs-tijdlijn |
| 10 | **Migratie** | Importtools voor **ServiceNow** (via de Table API), **TOPdesk** en **GLPI** |
| 11 | **Installatie** | Docker Compose, NL/EN |

## Fase 2 (na v1.0)

- Teams- en Slack-integratie
- On-call en roosters
- DevOps-changes vanuit Forgejo, GitLab en GitHub
- AI v2: eenvoudige verzoeken automatisch afhandelen (bijv. een wachtwoord resetten via Entra ID), met goedkeuring en de mogelijkheid om terug te draaien
- Multi-tenant beheer voor MSP's

## Niet in dit project

Discovery en event management (project **CMDB & ITOM**), hardware- en softwarebeheer (project **Assets**), beveiligingsincidenten (project **SecOps**).

## Succescriteria v1.0

| Criterium | Doel |
|---|---|
| Zelfstandig installeren | Een beheerder kan de module met de documentatie in gebruik nemen |
| Migratie vanaf TOPdesk, GLPI of ServiceNow | ≤ 5 werkdagen voor ≤ 20 agents |
| AI-classificatie zonder correctie geaccepteerd | ≥ 70% (na afstemming per installatie) |
| Cbw-oefenscenario binnen de termijnen | Elke stap en meldtermijn is terug te vinden op de tijdlijn |
| Tevredenheid van agents | Hoger dan met hun vorige tool |
