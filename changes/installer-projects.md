---
type: changed
pr: 87
breaking: false
---
`install.sh` handles a host that already has a Servry installation from another folder: instead of only stopping, it offers to install a second one next to it (`--project servry2 --port 4311`, stored as `COMPOSE_PROJECT_NAME` in `.env`) or to delete the other installation first (`--reset`, which asks you to type its name). It never reuses or deletes that data on its own. It also checks that the port is free, and running it again in the same folder keeps the installation under its own project name.
