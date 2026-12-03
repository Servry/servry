# AGENTS.md — werkafspraken

Dit bestand is voor iedereen die aan Servry werkt: mensen en AI-agents (bijv. ChatGPT/Codex of Claude). Lees het helemaal voordat je een taak oppakt.

## Rollen

| Rol | Wie | Wat |
|---|---|---|
| **Uitvoerder** | Een agent (bijv. ChatGPT/Codex) of een mens | Pakt een taak uit [`taken/`](taken/README.md) op, bouwt en test, en opent een pull request |
| **Reviewer** | Claude | Leest elke pull request na op correctheid, beveiliging, het rechtenmodel en de afspraken hieronder; keurt goed of vraagt om wijzigingen |
| **Initiatiefnemer** | De eigenaar van het project | Beslist over koers en nieuwe beslissingen, en merget |

## Servry in het kort

Servry — *service you own* — is een open source product voor servicemanagement dat iedereen vrij kan gebruiken (AGPL-3.0-or-later). Lees vóór je begint:

- [README](README.md): wat Servry is en hoe de code in elkaar zit;
- [docs/09 – Doelarchitectuur en opleveringen](docs/09-doelarchitectuur-en-opleveringen.md): waar we naartoe bouwen (1.0, 2.0, 3.0);
- [docs/06 – Beslissingen](docs/06-risicos-en-beslissingen.md): wat al besloten is;
- [docs/07 – Rechtenmodel](docs/07-rechtenmodel.md): het speerpunt van Servry.

## Harde regels

1. **Geen npm-afhankelijkheden**, ook geen devDependencies. Alleen wat Node zelf meelevert (`node:sqlite`, `node:http`, `node:net`, `node:tls`, `node:crypto`, `node:test`, ...). Protocollen (PostgreSQL, MySQL, OTLP, SMTP, S3, OIDC) schrijven we zelf.
2. **Node 24 of nieuwer, TypeScript zonder build-stap** (native type stripping):
   - geen `enum`, geen `namespace`, geen parameter properties in constructors;
   - imports met de extensie `.ts`, en `import type` voor alleen typen.
3. **Elk bronbestand begint met** `// SPDX-License-Identifier: AGPL-3.0-or-later`.
4. **Rechten gaan altijd via het rechtenmodel.** Alle toegang tot records loopt via `RecordService` (`packages/core/src/records.ts`) en de toegangsmotor. Alleen systeemprocessen gebruiken `SYSTEM_SUBJECT`. Elke nieuwe API (ook TM Forum en MCP) gebruikt dezelfde rechten als de gewone REST-API.
5. **Alleen SQL-databases zijn bron van waarheid** ([beslissing 10 en 11](docs/06-risicos-en-beslissingen.md)). SQL moet werken in SQLite, PostgreSQL en MySQL (zie taak T01 en T04).
6. **Open standaarden en cloud native eerst:** CloudEvents, OpenTelemetry, OIDC, SCIM, TM Forum Open API's, Helm.
7. **Taal:** documentatie, meldingen voor gebruikers en commentaar in het Nederlands; namen in de code in het Engels.
8. **Schrijf over Servry als open source product voor iedereen.** Geen klant-, verkoop- of pilottaal. "Klant" als begrip in het product (bijv. een klantaccount) mag wel.
9. **Beveiliging:**
   - waarden altijd als SQL-parameter, nooit in SQL plakken;
   - invoer valideren;
   - foutmeldingen en logs lekken geen gegevens of geheimen;
   - geheimen alleen via omgevingsvariabelen of bestanden, nooit in code of configuratie.
10. **Geen nieuwe beslissingen zelf nemen.** Is er een keuze die niet in de taak of in docs/06 staat? Zet de vraag in de pull request en kies de voorzichtigste optie.

## Commando's

| Commando | Wat |
|---|---|
| `npm test` | Alle tests (`node:test`). Moeten groen zijn vóór een pull request |
| `npm run regels` | Controleert de harde regels 1 tot en met 3: geen npm-afhankelijkheden, TypeScript zonder build-stap (geen `enum`, `namespace` of parameter properties, relatieve imports met extensie) en de SPDX-kop. Moet groen zijn vóór een pull request |
| `npm run demo` | Server met voorbeelddata op http://127.0.0.1:4310 (gebruikerswisselaar, alleen lokaal) |
| `helm lint deploy/helm/servry` | Controleert de Helm-chart |

## Structuur

```
packages/core              kern: schema, opslag, rechten, records, HTTP, gebeurtenissen, metrics, OpenTelemetry
packages/case-management   eerste module: zaken, accounts, contactpersonen, contracten
packages/crm-connectors    koppelingen met CRM's
apps/server                de server en het CLI-commando create-admin
apps/web                   de webinterface (zonder framework)
deploy/helm/servry         Helm-chart
docs/                      ontwerp en beslissingen
scripts/                   hulpscripts, zoals de regelcontrole
taken/                     de takenlijst: wat er gebouwd moet worden
```

## Een taak oppakken

1. **Kies** een taak in [`taken/`](taken/README.md) met `status: open` waarvan alle afhankelijkheden `klaar` zijn. Volg de volgorde in `taken/README.md`. Kijk ook naar de open pull requests (`gh pr list`): een taak met een (draft) pull request is bezet, ook als er op `main` nog `status: open` staat.
2. **Maak een branch:** `taak/<nummer>-<korte-naam>`, bijv. `taak/T02-postgres-client`. Eén taak per branch en per pull request.
3. **Claim de taak:** zet in het taakbestand `status: bezig` en `door: <naam van de agent>`, commit dat als eerste en open direct een **draft pull request**. Zo ziet iedereen dat de taak bezet is.
4. **Bouw binnen de scope.** Wat onder "Niet doen" staat, doe je niet. Kom je iets tegen dat buiten de taak valt, noteer het in de pull request.
5. **Klaar als:**
   - alle acceptatiecriteria uit de taak zijn gehaald;
   - `npm test` en `npm run regels` groen zijn en nieuwe code eigen tests heeft;
   - de documentatie is bijgewerkt waar de taak dat vraagt;
   - het taakbestand op `status: review` staat.
6. **Zet de pull request op "ready for review"**, met in de beschrijving: wat, waarom, hoe getest, en open vragen. Gebruik het sjabloon.

## Review en mergen

- `main` is beschermd. Wijzigingen komen er alleen via een pull request, en die kan pas gemerged worden als:
  - de checks `test`, `helm` en `regels` groen zijn;
  - de branch bij is met `main` (anders eerst `main` in de branch mergen of "Update branch").

  Rechtstreeks pushen, force-pushen en `main` verwijderen kan niet.
- Claude reviewt elke pull request en zet bevindingen als review in de pull request.
- Verwerk de bevindingen in dezelfde branch.
- Na goedkeuring van de review zet de uitvoerder als laatste commit het taakbestand en de tabel in `taken/README.md` op `status: klaar`. Daarna merget de initiatiefnemer; een losse commit op `main` kan niet.
- Merge nooit zelf en zet geen auto-merge aan, tenzij de initiatiefnemer daar om vraagt.

## Statussen van een taak

`open` → `bezig` → `review` → `klaar`. Kan een taak niet verder (bijv. omdat een beslissing nodig is), zet dan `status: geblokkeerd` met de reden.
