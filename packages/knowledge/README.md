# @servry/knowledge — Knowledge base

## Problem it solves

The same questions come back. Staff need one place for internal procedures, and requesters should be able to read
the answer themselves before they open a case. Agents want to point a requester to an article from a case.

## What is in it

- **Articles** (`kb_article`): title, text in Markdown, category, status (`draft`, `published`, `retired`) and audience
  (`internal` for staff only, `public` for requesters too). `version` goes up by one whenever the title or text
  changes; `published_at` is the first publication.
- **Links to cases** (`kb_article_case`): an article linked to a case, at most once.
- A web page under **Knowledge** (`#/kb`) with search, and an article page that renders the Markdown safely: HTML in
  an article is shown as text and never interpreted, and links only go to `http`, `https` and `mailto`
  (`web/markdown.js`).

## Needs

Core and [Case Management](../case-management/README.md) (for the links to cases and the requester roles).

## Switch it on

It is on by default. In a selection: `SERVRY_MODULES=case-management,knowledge`. In Helm:
`--set 'servry.modules={case-management,knowledge}'`.

## Who may do what

| | Staff | Requesters (`customer`) |
|---|---|---|
| Read articles | all, drafts and retired ones included | only `published` and `public`, without who wrote them |
| Write articles | create and change (retire instead of delete; administrators may delete) | no |
| Links to cases | read, create and remove | read, when they may read both the case and the article |

The rules are ordinary policies (`knowledge.*`), visible under **Permissions** and through `GET /api/access/policies`.

## Check that it works

```sh
curl -H "Authorization: Bearer $TOKEN" 'http://127.0.0.1:4310/api/t/kb_article?q=password'
```

The demo data has a public article, an internal procedure and a draft.

## API and events

- Articles and links are ordinary tables: `GET/POST /api/t/kb_article`, `GET/PATCH /api/t/kb_article/<id>`,
  `GET/POST /api/t/kb_article_case`, `DELETE /api/t/kb_article_case/<id>`. Search with `q` covers the title, text
  and category.
- Changes emit the usual CloudEvents (`io.servry.kb_article.created`, `.updated`, ...), so a search index or a
  publishing workflow outside Servry can follow them.

## Switch it off

Leave it out of `SERVRY_MODULES`. The menu item and the API routes for the two tables disappear; the data stays.
