# Security policy

Servry decides who may see and change service records, so we treat security reports as a priority. Thank you for reporting responsibly.

## Supported versions

Servry has not published a release yet. Until the first release, only the latest commit on `main` receives security fixes. After that, the [release policy](docs/06-risicos-en-beslissingen.md) applies: security fixes go to the latest release, to the previous minor release for three months after its successor ships, and to the previous major release for six months. See [T28](taken/T28-release-pipeline.md).

## Report a vulnerability privately

**Do not open a public issue, discussion or pull request for a vulnerability.**

Report it through GitHub private vulnerability reporting: [open a private security advisory](https://github.com/Servry/servry/security/advisories/new). Only the maintainers can see it.

Include what you can:

- the affected component (for example the access-control model, the REST API, authentication, the Helm chart);
- the commit or version you tested;
- steps to reproduce, using fictional data;
- the impact you expect, for example which role could read or change which records;
- any suggested fix.

Do not include real personal data, customer data or secrets. If evidence contains them, describe it and we will agree on a safe way to share it.

## What happens next

- We aim to acknowledge a report within five working days.
- We investigate, keep you informed in the advisory, and agree on a disclosure date with you. Our default is to publish within 90 days of the report, or earlier once a fix is released.
- We credit reporters in the published advisory unless you prefer to stay anonymous.
- Fixes are developed in a private fork of the advisory and released as a patch release.

## Scope

In scope: code in this repository, including the access-control model, the REST API, authentication and tokens, the event outbox, the web interface, the container image and the Helm chart.

Out of scope: the local demo's development user switcher (`SERVRY_DEV=1`), which is intentionally unauthenticated and must not be exposed; findings that require an already compromised host or administrator account; and vulnerabilities in third-party systems Servry connects to, which should be reported to those projects.

## Safe harbour

We will not pursue action against good-faith research that follows this policy, avoids privacy violations and service disruption, and only uses accounts and data you own or have permission to test.
