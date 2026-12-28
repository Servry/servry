# T50 — Assurance end-to-end test

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T46, T49

## Goal
The path from a failing line to an informed customer is tested as a whole.

## Scope
- One automated test on the simulator: a line fails, one service problem opens, the right customers are found and informed, the line recovers and the problem closes.
- The same scenario as a demo with a short guide.

## Acceptance criteria
- The test runs in `npm test` or in an existing CI job, within a time limit agreed in the pull request.
- The demo works by following only the documentation.

## Not in scope
- Load tests at the scale of a large operator.
