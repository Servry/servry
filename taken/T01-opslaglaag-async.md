# T01 — Opslaglaag asynchroon met dialecten

status: review
door: Claude (branch claude/project-thread-21tuh2)
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: —

## Doel
De opslaglaag ondersteunt naast SQLite ook PostgreSQL en MySQL ([beslissing 10](../docs/06-risicos-en-beslissingen.md)). Database-drivers zijn asynchroon, dus de opslaglaag en alles wat erop leunt wordt `async`. Deze taak doet dat met alleen SQLite, zodat T02, T03 en T04 er daarna op kunnen aansluiten.

## Context
- Alle SQL loopt nu via de klasse `Store` in `packages/core/src/db.ts`, synchroon op `node:sqlite`.
- Synchroon gebruik zit in: `records.ts`, `access/engine.ts`, `access/compile.ts` (`$can` laadt records), `platform.ts`, `events.ts`, `metrics.ts`, `ops.ts`, `http.ts`, `core-module.ts`, `case-management` (hooks, computed fields, metrics, seed, subject enricher), `crm-connectors` (sync, routes), `apps/server` (app, main, cli) en alle tests.

## Ontwerp (volg dit)
1. **Interface per verbinding**, die T02 en T03 ook implementeren (`packages/core/src/db/types.ts`):
   ```ts
   export type SqlValue = string | number | bigint | null | Uint8Array;
   export interface QueryResult { rows: Row[]; affected: number; insertId?: number }
   export interface DbConnection { query(sql: string, params?: SqlValue[]): Promise<QueryResult>; }
   export interface PooledConnection extends DbConnection { release(): void; }
   export interface DbDriver { readonly dialect: Dialect; acquire(): Promise<PooledConnection>; close(): Promise<void>; }
   ```
2. **`Store` wordt asynchroon** (`all`, `get`, `run`, `exec`, `transaction`, `migrate`, `nextSequence`, `ping`, `close`). De SQL in de code blijft geschreven met `?` en `"identifiers"`; het dialect vertaalt (zie 4).
3. **Transacties via `AsyncLocalStorage`:** `transaction(fn)` pakt één verbinding, doet `BEGIN`, en elke query binnen `fn` (ook in hooks) gaat via die verbinding. Geneste transacties worden savepoints (`SAVEPOINT sp_n`, `RELEASE SAVEPOINT sp_n`, `ROLLBACK TO SAVEPOINT sp_n`). Een fout met `retryable: true` (serialisatieconflict, deadlock) wordt op het hoogste niveau maximaal 3 keer opnieuw geprobeerd.
4. **Dialect** (`packages/core/src/db/dialects.ts`), nu alleen SQLite volledig; PostgreSQL en MySQL volgen in T04. Het dialect bepaalt: kolomtypen, vertaling van de SQL, hoofdletterongevoelig zoeken, introspectie van kolommen, indexen, "insert or ignore" en volgnummers.
5. **SQLite-driver** (`packages/core/src/db/sqlite.ts`) met één verbinding achter een mutex: wie de verbinding heeft (ook een hele transactie), houdt die tot `release()`. Anders lopen gelijktijdige verzoeken door elkaars transactie heen.
6. **Zoeken:** `LIKE ... ESCAPE '!'` (niet `'\'`, dat werkt niet in MySQL) en escape `!`, `%` en `_` met `!`.
7. **Interne tabellen** (`_timeline`, `_sequence`, `_outbox`, nieuw `_lease`) worden via één functie aangemaakt met abstracte kolomsoorten (`autoid`, `key`, `text`, `bigint`, `bool`, `double`), zodat T04 alleen de vertaling per dialect hoeft toe te voegen. `events.ts` maakt zijn tabel dus niet meer zelf.
8. **`Platform.create(opts)`** (async) vervangt `new Platform(...)`: eerst schema en beleid opbouwen, dan migreren, systeemgebruiker en `onReady`. `opts.db` mag een pad, `:memory:` of later een URL zijn.
9. **Async toegestaan in uitbreidingspunten:** hooks, subject enrichers, `seed`, `onReady`, route-handlers, computed fields (`compute` en `ctx.lookup` geven een Promise) en metrics-collectors (`collect()` en `render()` worden async; ook de OTLP-export en `/metrics`).
10. **Toegangsmotor:** `sqlFilter`, `queryableFields` en het compileren naar SQL blijven synchroon. Alles wat een record evalueert (`canRow`, `canId`, `canCreate`, `canUpdateTo`, `readableFields` met record, `writableFields`, `explain`, `evaluate`, `trace`) wordt async.
11. **`events.withoutEvents`** gebruikt `AsyncLocalStorage` in plaats van een teller, zodat het onderdrukken niet lekt naar gelijktijdige verzoeken.

## Acceptatiecriteria
- Alle bestaande tests zijn omgezet en groen; het gedrag is ongewijzigd.
- Nieuwe tests: gelijktijdige transacties op SQLite lopen niet door elkaar; een geneste transactie die faalt, draait alleen haar eigen deel terug; `withoutEvents` lekt niet naar een gelijktijdige transactie.
- `grep -rn "DatabaseSync" packages apps` vindt alleen nog `db/sqlite.ts`.
- Geen npm-afhankelijkheden.

## Niet doen
- Geen PostgreSQL- of MySQL-code (T02, T03, T04).
- Geen wijzigingen in het rechtenmodel zelf of in de API.
