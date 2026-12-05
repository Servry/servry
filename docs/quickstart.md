# Try Servry locally

Servry is an open-source service management platform you can run yourself. This quickstart uses the current development branch, a local SQLite database in memory, and fictional data. It is not a production deployment.

## Start the demo

You need Git and Node.js 24 or later.

```bash
git clone https://github.com/pehur00/servry.git
cd servry
npm ci
npm run demo
```

Open [the local demo](http://127.0.0.1:4310). The demo binds to loopback by default. Keep it local: its development-only user switcher is not authentication. Do not enter real customer data. Stop it with Ctrl+C; demo records reset when the process stops.

## Follow one case from both sides

1. In the top-right menu select **Linda Smit**, a sample customer. Open **Nieuwe zaak** (New case).
2. Enter a subject and description, choose **Bouwgroep Noord** as the account and select **2 - Hoog** (High) as the priority. Select **Aanmaken** (Create).
3. Switch to **Fatima El Amrani**, a sample support agent. Set the status to **In behandeling** (In progress) and save.
4. Under **Gesprek** (Conversation), post a customer reply and then a separate **Interne notitie** (Internal note).
5. Switch back to Linda. Her view should show the reply but not the internal note. **Tijdlijn** (Timeline) records the case status change.

The current preview still displays Dutch UI labels. This English guide does not change application behaviour, identifiers, or stored data.

If a step is unclear or fails, open a [GitHub issue](https://github.com/pehur00/servry/issues) with the step and the expected and actual results. Do not include personal data or secrets.
