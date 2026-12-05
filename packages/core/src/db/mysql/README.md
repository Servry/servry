# MySQL-client

T04 kan `createMysqlDriver(url, dialect, options)` importeren uit `index.ts`. Geef het MySQL-dialect mee uit de opslaglaag. Gebruik een verbinding uit `acquire()` voor de volledige transactie en geef haar in een `finally` terug met `release()`. Sluit de pool met `close()`.

Bijvoorbeeld `mysql://servry@localhost:3306/servry?ssl-mode=verify-identity`. Geef het wachtwoord via de optie `password` of `MYSQL_PWD`. Geef een eigen CA als PEM-inhoud mee via `ca`. Standaard controleert de client de certificaatketen en hostnaam. Met `required` vindt alleen versleuteling plaats. Met `disabled` verloopt de sessie zonder TLS. Een volledige SHA-2-aanmelding mag in dat laatste geval alleen als `allowPublicKeyRetrieval` expliciet aanstaat. Een zo opgevraagde RSA-sleutel bewijst de identiteit van de server niet.

SQL met waarden gebruikt uitsluitend prepared statements. Elke sessie bewaart maximaal 256 statements (`statementCacheSize`). MySQL accepteert enkele transactieopdrachten uitsluitend als tekstcommando. Daarvoor herkent de client alleen `BEGIN`, `START TRANSACTION` en savepointopdrachten met één eenvoudige SQL-identifier. De statische sessie-instellingen gebruiken hetzelfde tekstprotocol.

De standaardpool heeft maximaal tien verbindingen en een wachttijd van tien seconden. Met `max`, `acquireTimeout` en `operationTimeout` zijn grootte, wachttijd en tijdslimiet per operatie in te stellen. Tijden zijn in milliseconden. De pool sluit een verbinding die met een open transactie of uitgeschakelde autocommit wordt vrijgegeven.

Draai vanuit de repository `node --test packages/core/src/db/mysql/client.test.ts`. Met `SERVRY_TEST_MYSQL_URL`, `MYSQL_PWD` en eventueel `SERVRY_TEST_MYSQL_CA` (bestandspad) draait ook de integratietest. Gebruik een testdatabase met TLS, een `caching_sha2_password`-account en toestemming voor tijdelijke tabellen. De pakkettest verstuurt ruim 16 MiB en vereist een passende `max_allowed_packet` (bijvoorbeeld de MySQL 8.4-standaard van 64 MiB).
