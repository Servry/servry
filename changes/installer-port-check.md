---
type: fixed
pr: 88
breaking: false
---
`install.sh` no longer reports success when another program already uses the port: before starting it checks that the port is free on the machine (not only among containers, which matters with Colima and Podman machine), and afterwards it checks that the printed address reaches Servry itself. `--port` on a second run moves an existing installation to another port. The installer now installs in the current folder by default (`--dir` for another one) and prints the full path.
