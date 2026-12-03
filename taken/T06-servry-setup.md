# T06 — `servry setup`: databasekeuze met een korte setup

status: open
door: —
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: T04

## Doel
De connectorvariant uit [docs/09](../docs/09-doelarchitectuur-en-opleveringen.md#setup-met-connector): met een paar vragen een bestaande database kiezen en Servry configureren.

## Scope
- CLI-commando `servry setup` (`apps/server/src/setup.ts`, met `node:readline`). Vragen:
  1. waar Servry draait (Compose of Kubernetes);
  2. welke databasefamilie (PostgreSQL of MySQL);
  3. adres, poort, database, gebruiker; het wachtwoord via een bestand of een Kubernetes-Secret (de setup vraagt de naam, niet het wachtwoord zelf voor in de configuratie);
  4. TLS (standaard verplicht met controle van het certificaat);
  5. controle: verbinden, versie, rechten om tabellen te maken, migreren.
- **Zonder vragen** met opties (`--db-url`, `--password-file`, `--target compose|helm`, `--yes`), voor CI.
- **Uitvoer:** een Helm-values-bestand of een `.env` voor Compose. Nooit een wachtwoord in het uitvoerbestand.
- Duidelijke meldingen bij veelvoorkomende fouten (verbinding geweigerd, verkeerd wachtwoord, certificaat klopt niet, te weinig rechten, te oude versie).

## Acceptatiecriteria
- Tests voor het niet-interactieve pad tegen SQLite en (als de testvariabelen gezet zijn) PostgreSQL en MySQL.
- Test: het uitvoerbestand bevat nooit het wachtwoord.
- README en docs/09 beschrijven het commando.
