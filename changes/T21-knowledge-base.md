---
type: added
pr: 70
breaking: false
---
Knowledge base, a new module `knowledge` (on by default): articles in Markdown with a category, status (draft, published, retired), audience (internal or public) and a version that goes up with each text change, and links between articles and cases. Staff read and write every article; requesters read published public articles and the links on their own cases. Search goes through the list API (`q`). The web workspace has a **Knowledge** page that renders Markdown without ever interpreting HTML. See packages/knowledge/README.md.
