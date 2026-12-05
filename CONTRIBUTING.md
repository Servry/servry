# Contributing to Servry

Thank you for helping build Servry, an open-source service management product for everyone. People and AI agents can contribute, and both follow the same rules.

## Ways to contribute

- **Try it and report what you find.** Follow the [quickstart](docs/quickstart.md) and [open an issue](https://github.com/Servry/servry/issues/new/choose) with what you tried, what happened and what you expected.
- **Suggest a feature or improvement.** Use the feature request form. Explain who it helps and what they are trying to do.
- **Improve documentation.** Corrections, clearer wording and English translations of Dutch pages are welcome ([issue #6](https://github.com/Servry/servry/issues/6)).
- **Build a task.** The [backlog](taken/README.md) lists everything planned for Servry 1.0, with scope, acceptance criteria and dependencies.

Report security vulnerabilities privately, as described in [SECURITY.md](SECURITY.md). Never in a public issue.

## Before you start

Read [AGENTS.md](AGENTS.md). It is the single source of the working agreements for everyone, including the hard requirements every change must meet:

- no npm dependencies, not even devDependencies;
- Node.js 24 or later and TypeScript without a build step;
- an SPDX header on every source file;
- all record access through `RecordService` and the access-control model;
- only open, vendor-neutral standards at integration points;
- English for documentation, code and user-facing text.

The [decisions](docs/06-risicos-en-beslissingen.md) record choices already made. If your change needs a choice that is not settled there, raise it in the issue or pull request instead of deciding it yourself.

## Set up locally

You need Git and Node.js 24 or later. Nothing is downloaded from npm.

```bash
git clone https://github.com/Servry/servry.git
cd servry
npm ci           # links the local workspace packages only
npm run demo     # http://127.0.0.1:4310 with fictional data in memory
npm test         # all tests with node:test
npm run regels   # checks the machine-checkable requirements
helm lint deploy/helm/servry   # if you change the Helm chart
```

Integration tests for the PostgreSQL and MySQL clients run only when a test database is configured. See [AGENTS.md](AGENTS.md#integration-tests).

## Make a change

1. For a backlog task, follow [Starting a task](AGENTS.md#starting-a-task): claim it, use one branch and one draft pull request per task.
2. For a small fix that is not in the backlog, open an issue first unless the fix is obvious, such as a typo.
3. Keep changes focused. Add tests for new behaviour.
4. Make sure `npm test` and `npm run regels` pass.
5. Open a pull request with the template filled in: what changed, why, how you tested it and which questions remain.

## Review

Every pull request is reviewed before it is merged, including against the open-standards and integration requirements. Address findings on the same branch. `main` is protected and requires passing `test`, `helm` and `regels` checks and an up-to-date branch.

## AI-assisted contributions

AI agents are welcome contributors. The agent, or the person running it, is responsible for the result in the same way as any contributor: it must follow AGENTS.md, pass the checks and be explained in the pull request. See [AGENTS.md](AGENTS.md#ai-agents) for the agent-specific rules.

## Code of conduct

Everyone taking part in Servry follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Servry is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). By contributing, you agree that your contribution is licensed under the same terms.
