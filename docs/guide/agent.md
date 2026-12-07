# Installing Servry with an AI agent

A coding agent that can run commands on your machine, such as Claude Code or Codex, can install Servry for you
by following this guide. Copy the prompt below into the agent, in an empty folder, and fill in the two lines at
the top. The agent works as you, with your permissions, so read what it proposes before you allow a command.

The prompt asks the agent to use [the installer](1-install.md#quick-install-with-the-installer) for Compose and to
check every step, and it tells the agent what it must not do on its own.

## The prompt

````text
Install Servry, an open-source service management product, on this machine and check that it works.

Version: 1.0.0-alpha.10
Administrator email: admin@example.org

Follow the official guide and nothing else:
- Guide: https://github.com/Servry/servry/tree/v1.0.0-alpha.10/docs/guide (start with 1-install.md, way A,
  "Quick install with the installer").
- Use exactly the version above; never "latest" or "main".

Steps:
1. Check the prerequisites and tell me what you found: Docker or Podman running, and Compose v2 as
   `docker compose`, standalone `docker-compose` (2.x or later) or `podman compose`; curl or wget. On macOS
   without Docker Desktop, Colima works. If something is missing, stop and tell me what to install; do not
   install system software yourself.
2. Make a folder `servry` and work in it; the installation lives there. Download install.sh from
   https://raw.githubusercontent.com/Servry/servry/v1.0.0-alpha.10/install.sh, show me a short summary of what it
   does, and run it there with `sh install.sh --email <administrator email>`.
3. Check the installation:
   - `<compose> ps` in the installation folder shows servry and postgres as healthy;
   - `curl -fsS -H "Authorization: Bearer <token>" http://127.0.0.1:4310/api/me` returns the administrator
     with the role admin.
4. Report to me: the version, the folder, the Compose command used, the result of each check, and the
   administrator token (it is shown only once). Do not write the token to any other file.

Rules:
- Do not run `down -v`, delete Docker volumes, or remove folders that you did not create. If the installer
  stops because an earlier installation exists, stop and ask me.
- Do not publish Servry beyond 127.0.0.1, change firewall settings, or put secrets in files other than
  the .env of the installation.
- If a step fails, read docs/guide/troubleshooting.md and the Servry log (`<compose> logs --tail 50 servry`),
  tell me what you found, and ask before you try something that is not in the guide.
````

## After the agent is done

Sign in at `http://127.0.0.1:4310` with **Sign in with token**, then continue with
[2. Configure](2-configure.md). You can give the agent later chapters too, one at a time, in the same way: name the
chapter, the values it needs (such as your domain or identity provider) and ask it to run the chapter's checks.

To remove a trial installation completely: `docker compose down -v` in the installation folder (this deletes all
data), then remove the folder. With a separate Colima profile, `colima delete --profile servry` removes everything
at once.
