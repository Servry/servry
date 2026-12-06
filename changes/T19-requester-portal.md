---
type: added
pr: 78
breaking: false
---
Requester portal: users of kind `customer` now start on a portal page with knowledge base search (when the `knowledge` module is on), a button to report a problem, their open requests (the ones that wait for their reply are marked) and recently closed ones. Case pages tell a requester when a reply is expected from them or when a resolved case can be closed. The menu for requesters is shorter. No new permissions: the portal only uses the REST API and the existing policies. Module web parts can now give `nav` and `home` a `when` condition and a menu label as a function, and read the signed-in user with `kit.me()`.
