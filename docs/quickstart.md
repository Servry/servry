# Try Servry locally

Servry is an open-source service management platform you can run yourself. This quickstart uses the current development branch, a local SQLite database in memory, and fictional data. It is not a production deployment.

## Start the demo

You need Git and Node.js 24 or later.

```bash
git clone https://github.com/Servry/servry.git
cd servry
npm ci
npm run demo
```

Open [the local demo](http://127.0.0.1:4310). The demo binds to loopback by default. Keep it local: its development-only user switcher is not authentication. Do not enter real customer data. Stop it with Ctrl+C; demo records reset when the process stops.

## Follow one case from both sides

1. In the top-right menu select **Linda Smit**, a sample customer. Open **New case**.
2. Enter a subject and description, choose **Bouwgroep Noord** as the account and select **2 - High** as the priority. Select **Create**.
3. Switch to **Fatima El Amrani**, a sample support agent. Open the case, set the status to **In progress** and select **Save**.
4. Under **Conversation**, choose **Reply (visible to customer)**, write a reply and select **Post**. Then choose **Internal note**, write a note and select **Post**.
5. Switch back to Linda. Her view should show the reply but not the internal note. **Timeline** records the case status change.

The case screens are in English; some other screens, such as accounts and permission rules, still show Dutch labels until the interface translation is finished. The sample people and organisations have Dutch names; the data is fictional.

If a step is unclear or fails, open a [GitHub issue](https://github.com/Servry/servry/issues) with the step and the expected and actual results. Do not include personal data or secrets.
