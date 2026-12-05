# T21 — Knowledge base

status: open
door: —
oplevering: Servry 1.0 · milestone workspace and channels
afhankelijk van: T01

## Goal
Knowledge articles for staff and requesters, which can be linked to cases.

## Scope
- New package `packages/knowledge` (`@servry/knowledge`): article (title, text in Markdown, status draft/published/retired, audience internal/public, category, version) and a link article ↔ case.
- Policies: staff write; published public articles are readable for requesters.
- Search through the existing list API (`q`).
- A small, safe Markdown renderer in the web interface (no raw HTML).

## Acceptance criteria
- Tests for policies and search; a test that shows that HTML in an article is not executed.
