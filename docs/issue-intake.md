# How a Servry issue moves forward

Tell us what you tried, what happened, and who it affects. A short example helps. You can open an issue while details are still unknown. The people triaging it fill in the progress note as they learn more. Keep personal data, secrets, and sensitive security evidence out of public reports.

## Copyable progress note

Copy this note to the linked issue. Keep the milestones that apply, check completed steps, and link the relevant work or evidence. Mention priority or dependencies only when they explain a delay or decision.

```markdown
Outcome: [In one sentence, say where the request stands and why.]

- [x] Confirm the request and who it helps.
- [ ] Agree on the first deliverable.
- [ ] Link the PR and test results.
- [ ] Record the independent review.
- [ ] Record what landed or why work was deferred.

Next: [Responsible role] will [take the next action].
```

## Worked example · English as the project language

At the time of the [progress update on issue #6](https://github.com/pehur00/servry/issues/6#issuecomment-7433726818), the first English-language changes were ready for review.

- [x] Confirm the goal of making English the default while preserving behaviour and public identifiers.
- [x] Prepare the English working agreements and demo quickstart in [PR #8](https://github.com/pehur00/servry/pull/8). The browser walkthrough and CI passed.
- [ ] Record the review and merge decision on the issue.
- [ ] Open a PR for the tested customer case UI.

Next: The independent reviewer will check the policy and quickstart in PR #8.

The [Codex intake skill](../.agents/skills/servry-issue-intake/SKILL.md) explains how to check dependencies, choose an outcome, and prepare these updates.
