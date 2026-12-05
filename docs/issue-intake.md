# How a Servry issue moves forward

Tell us what you tried, what happened, and who it affects. A short example helps. You can open an issue while details are still unknown. The people triaging it fill in the progress note as they learn more. Keep personal data, secrets, and sensitive security evidence out of public reports.

## Copyable progress note

```markdown
- Problem and impact:
- Related issues, tasks, or PRs (including duplicates):
- Roadmap fit and suggested priority, with reason:
- Dependencies and existing claims:
- Smallest deliverable and how to tell it works:
- Outcome: ready / needs info / blocked / duplicate / deferred / maintainers' decision
- Next step and responsible role:
- Milestones on this issue: claim or PR → test result → independent review → landing or deferral
```

Mark unknowns as open questions. Link milestone updates back to the original issue so the reporter can follow along. A proposed priority is an ordering suggestion. Maintainers confirm release plans separately.

## Worked example · English as the project language

[Issue #6](https://github.com/pehur00/servry/issues/6) describes a barrier for people who cannot read Dutch. Its scope includes contributor guidance, examples, and text people see when using Servry.

- **Fit and priority.** English guidance helps contributors work on the service desk now. Start with the language policy and an inventory so each later translation has a clear scope.
- **Related work and claims.** [PR #8](https://github.com/pehur00/servry/pull/8) covers the policy and demo quickstart. Reuse that work. Check current task claims and open PRs before proposing the next slice.
- **Example outcome.** **Ready** for independent review of the policy and quickstart slice. The reviewer can follow the English instructions from a clean checkout, open the demo, and confirm a customer can create a case. The wider translation remains separate work.
- **Evidence to post.** Link the PR and record the tested revision, walkthrough result, and independent review outcome on #6. Before closing the wider issue, verify its compatibility criteria and record the project test, rules, and Helm results.

The [Codex intake skill](../.agents/skills/servry-issue-intake/SKILL.md) explains how to check dependencies, choose an outcome, and prepare these updates.
