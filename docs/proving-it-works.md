# How we prove Servry works end to end

Servry makes a few promises: one permission model behind every interface, open standards at every edge, and AI
agents that work as accountable users. This page says how each promise is checked, so you can verify it yourself
instead of taking our word for it. Every check below runs in CI on every pull request, except the
upgrade test, which runs in the release workflow. The image smoke test runs on every pull request and again at release.

## The end-to-end journey

[`apps/server/test/e2e-journey.test.ts`](../apps/server/test/e2e-journey.test.ts) follows one customer issue from
report to resolution. It does not build Servry inside the test. It starts the real server process
(`apps/server/src/main.ts`), configured only through environment variables as an operator would, creates the first
administrator with the `create-admin` command, and from then on talks to Servry only through its public
interfaces. Every actor signs in with its own API token.

| Step | Actor | Interface | What is checked |
|---|---|---|---|
| 1 | Customer | TM Forum TMF621 | The ticket is created for the customer's own account and contact, and is a case in Servry |
| 2 | External receiver | CloudEvents over HTTP | A `io.servry.case.created` event arrives, structured mode, with the configured `source` |
| 3 | Service desk agent | REST API | The case is in the unassigned work list; the agent picks it up and the SLA clock runs |
| 4 | AI agent | MCP | The agent reads the case and adds an internal note; the note is marked `via: mcp` and `actor_type: agent` |
| 5 | Workflow engine | REST API | An external workflow (standing in for n8n, Temporal, Flowable or Operaton) resolves the case with its own token; resolving without notes is refused |
| 6 | Customer | TMF621 and REST API | The customer sees the resolution and the reply, not the internal note or internal fields |
| 7 | Another customer | REST API and TMF621 | Sees nothing and can change nothing: the case is not found |
| 8 | Operator | Timeline, CloudEvents, `/metrics` | The history names every actor, status events arrive in order and once, the AI agent's events carry `actor_type: agent`, and Prometheus metrics are exposed |

The non-human actors are ordinary users with the role `agent`, created by the administrator through the REST API.
There are no special integration permissions: what an AI agent or a workflow engine may do is decided by the same
[access-control model](07-access-control-model.md) as for a person.

Run it on its own with:

```sh
node --test apps/server/test/e2e-journey.test.ts
```

## Other checks

| Promise | Checked by |
|---|---|
| One rule is both the SQL filter and the record check | Tests in `packages/core/test/` for the policy engine, and the portal tests in [`apps/server/test/portal.test.ts`](../apps/server/test/portal.test.ts) |
| The same SQL works in SQLite, PostgreSQL and MySQL | The `test-postgres` and `test-mysql` CI jobs, which run the storage tests against several server versions |
| The container image and the Helm chart start and answer | The smoke test in [`scripts/ci/smoke-test.sh`](../scripts/ci/smoke-test.sh), run against the image on every pull request and again in every release |
| Upgrades keep existing data | The upgrade test from the previous release, run in the release workflow; see [migrations](migrations.md) |
| TM Forum APIs follow their specifications | Tests in `packages/tmf-api/test/` |
| MCP follows the protocol and the user's permissions | [`packages/case-management/test/mcp.test.ts`](../packages/case-management/test/mcp.test.ts) |
| Events are delivered in order, retried, and never lost in a failed change | [`apps/server/test/events.test.ts`](../apps/server/test/events.test.ts) |

## Seeing it

The [product tour](media/servry-demo.mp4) shows the same ideas in the web interface: an agent logs a case, the SLA
starts, and a customer sees only what they may see.
