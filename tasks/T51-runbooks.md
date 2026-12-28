# T51 — Runbooks and the first executor

status: open
owner: —
release: Servry 2.0 · service assurance, phase 2
depends on: T31, T50

## Goal
Servry can start a tested recovery step in an external tool and check the result.

## Scope
- A runbook record: conditions, action, parameters, check afterwards and the way back. Runbooks are configuration as code.
- An open contract for executors: Servry decides, the external tool executes. One reference executor first; choose it in the pull request from open-source tools such as Ansible Rulebook, StackStorm and Rundeck.
- Every run needs an approved proposal (T31) and appears in the timeline.

## Acceptance criteria
- A runbook runs against the simulator, and running it twice does no harm.
- A failed run or a missing answer is reported as such, never as success.
- Servry holds no network credentials; these stay in the executor.

## Not in scope
- Running without approval (T55), and an editor for runbooks.
