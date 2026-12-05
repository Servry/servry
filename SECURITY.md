# Security policy

Servry decides who may see and change service records, so we treat security reports as a priority. Thank you for reporting responsibly.

## Supported versions

Security fixes go to the latest release, to the previous minor release for three months after its successor
ships, and to the previous major release for six months after the next major ships. Pre-releases (such as
`1.0.0-alpha.1`) and `edge` images receive no fixes; upgrade to the next one. Until the first stable release,
fixes land on `main` and in the next pre-release. The full policy is in [docs/releasing.md](docs/releasing.md#support-policy).

To check that an image, chart or source archive is the one Servry published, verify its signature as described in
[docs/releasing.md](docs/releasing.md#verify-a-release).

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
- Fixes are developed in a private fork of the advisory and published as a patch release of every supported version, together with a GitHub Security Advisory.

## Scope

In scope: code in this repository, including the access-control model, the REST API, authentication and tokens, the event outbox, the web interface, the container image and the Helm chart.

Out of scope: the local demo's development user switcher (`SERVRY_DEV=1`), which is intentionally unauthenticated and must not be exposed; findings that require an already compromised host or administrator account; and vulnerabilities in third-party systems Servry connects to, which should be reported to those projects.

## Safe harbour

We will not pursue action against good-faith research that follows this policy, avoids privacy violations and service disruption, and only uses accounts and data you own or have permission to test.
