# Change files

Every pull request that changes what Servry does adds one file to this folder. When a release is prepared,
`npm run release:prepare` bundles the files into a new section of [CHANGELOG.md](../CHANGELOG.md) and deletes
them. This keeps the changelog accurate without merge conflicts in one shared file. See
[docs/releasing.md](../docs/releasing.md) for the release process.

## When you need one

The `changelog` check requires at least one new file here when a pull request changes `packages/`, `apps/`,
`deploy/` or the `Containerfile`. For a change nobody running Servry would notice, such as a refactoring
or a test-only change, a maintainer can set the `no-changelog` label instead. Documentation-only changes
don't need a file. You may still add one, for example for an important documentation change.

## Format

Name the file after the task or the topic, for example `changes/T08-tmf621.md`. The file starts with front
matter between two `---` lines, followed by one or more sentences for people who run or integrate Servry:

```markdown
---
type: added        # added | changed | deprecated | removed | fixed | security
pr: 14
breaking: false    # true adds the text below to "Upgrade notes"
---
TMF621 Trouble Ticket: create, search and follow cases through the TM Forum API.
```

| Field | Required | Values |
|---|---|---|
| `type` | yes | `added`, `changed`, `deprecated`, `removed`, `fixed` or `security`, the groups of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) |
| `pr` | yes | The number of the pull request. Open the draft pull request first, then add the file |
| `breaking` | no | `true` when people must do something when they upgrade, or when a public contract changes (see [docs/releasing.md](../docs/releasing.md#what-is-a-public-contract)). Default `false` |

Write the text below the front matter:

- in English, as one list item, with no headings;
- about the effect, not the implementation: what can people do now, what changed for them;
- for `breaking: true`, what people must do when they upgrade, because this text goes under "Upgrade notes".

The check validates every file in this folder on each pull request, so a mistake shows up before a release.
