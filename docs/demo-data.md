# Demo data

To try Servry with realistic cases, load one or more demo scenarios into your installation. Every scenario is
fictional: the organisations, people, email addresses (all under `.test`) and cases are made up.

| Scenario | What you get |
|---|---|
| `telecom-b2c` | The telecom operator Kestrel Telecom with consumers: customers without an account, most with a personal contract for their fibre and mobile subscription, a few who use the portal. Cases about outages, porting a number, invoices, moving house and a complaint about a missed appointment. |
| `telecom-b2b` | The same operator with business customers: a logistics company with two sites as child accounts, a hospital with critical connectivity, a municipality, a bakery and a design studio without a contract. Cases about a leased line outage, a SIP trunk, eSIM orders, latency between sites and a confidential fraud case. |
| `managed-it` | The IT service provider Brightline IT, which runs the workplaces of small organisations: an accountancy firm, a dental practice, a childcare organisation with two locations and an architecture firm. Cases about laptops, backups, onboarding, a phishing email and Wi-Fi. |

Each scenario brings its own staff, groups, SLA policies, accounts, contacts, contracts, cases with notes and, with
the knowledge module, a few knowledge articles. The two telecom scenarios share the operator's staff, groups and SLA
policies, so you can load both. Cases are dated relative to the moment you load them: some are new, some are
waiting for the customer, some have breached their SLA, and some were resolved days ago.

## Load a scenario

With Compose, in the folder of your installation:

```bash
docker compose exec servry node apps/server/src/cli.ts seed --list         # the scenarios
docker compose exec servry node apps/server/src/cli.ts seed telecom-b2c telecom-b2b
```

Or let the installer do it, for a new or an existing installation (run it in the same folder again):

```bash
sh install.sh --email you@example.org --demo telecom-b2c,telecom-b2b
```

In Kubernetes: `kubectl exec deploy/servry -- node apps/server/src/cli.ts seed managed-it`. From a clone of the
repository: `node apps/server/src/cli.ts seed telecom-b2c`, with `SERVRY_DB_URL` or `SERVRY_DB` set as for the
server.

The command prints how many records it created. Refresh the workspace to see the cases.

## Safe to repeat

Every record of a scenario has a fixed id that starts with the scenario's prefix (`tel-`, `b2c-`, `b2b-` or
`msp-`). Loading a scenario again creates only what is missing and never overwrites a record, so changes you made to
the demo data stay. The data is stored without CloudEvents, like the sample data of development mode, so event
receivers do not see it. It never sets a default SLA policy or changes anything outside its own records.

The demo staff and customers are ordinary users without a password or API token, so nobody can sign in as them
until an administrator issues a token. To look at the portal as a demo customer, open one of them, for example
`b2c-u-noor`, under **Users** in the workspace and choose **Issue API token**.

## Remove demo data

There is no command to remove a scenario: delete its records in the workspace or through the REST API, or start
with a fresh installation. Use a separate installation for demonstrations (`sh install.sh --project demo --port
4311 --demo telecom-b2c`) when you do not want demo data next to real data.
