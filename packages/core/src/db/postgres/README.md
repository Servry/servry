# PostgreSQL-client

T04 kan `createPostgresDriver(url, dialect, options)` importeren uit `index.ts`. Geef het PostgreSQL-dialect mee uit de opslaglaag. Gebruik `acquire()` voor één sessie, roep in een `finally` altijd `release()` aan en sluit de pool af met `close()`.

Bijvoorbeeld `postgres://servry@localhost:5432/servry?sslmode=verify-full&schema=public`. Geef het wachtwoord via de optie `password` of `PGPASSWORD`. Met `ca` geef je de PEM-inhoud van een eigen CA mee. Standaard controleert TLS zowel de certificaatketen als de hostnaam. De expliciete modus `require` versleutelt zonder identiteitscontrole. De modus `disable` is beperkt tot loopback.

De standaardpool heeft maximaal tien verbindingen en een wachttijd van tien seconden. Met `max`, `acquireTimeout` en `operationTimeout` zijn grootte, wachttijd en tijdslimiet per operatie in te stellen. Tijden zijn in milliseconden. Een open of mislukte transactie bij vrijgave sluit de verbinding. Na een verbindingsfout opent een volgende aanvraag een nieuwe sessie.

Draai vanuit de repository `node --test packages/core/src/db/postgres/client.test.ts`. Met `SERVRY_TEST_POSTGRES_URL`, `PGPASSWORD` en eventueel `SERVRY_TEST_POSTGRES_CA` (bestandspad) draait ook de integratietest. Gebruik daarvoor een testdatabase met SCRAM, TLS en toestemming voor tijdelijke tabellen. De test beëindigt zijn eigen backend om herstel na verbindingsverlies te controleren.
