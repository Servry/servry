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

Share one browser on the machine running the demo. One person plays the customer and the other plays the support agent. The same person can also play both roles.

1. **Customer.** Select **Linda Smit** in the top-right menu and open **New case**. Use a fictional subject such as `Training room printer offline` and describe the problem. Choose **Bouwgroep Noord** as the account and select **Create**. Write down the case number shown next to the subject.
2. **Hand off.** Select **Cases** to leave the detail page. Give the agent the case number or subject and hand over the keyboard.
3. **Support agent.** Switch to **Fatima El Amrani**. From **Cases**, use the **Open** tab, enter the number or subject in **Search…**, and press Enter. Open the matching row and check the case number. Under **Details**, set the status to **In progress** and select **Save**.
4. Under **Conversation**, choose **Reply (visible to customer)**, enter `We are checking the printer.` and select **Post**. Then choose **Internal note**, enter `Bring the spare cable.` and select **Post**. Check that the agent can see both messages before handing back the keyboard.
5. **Customer.** Switch back to Linda. Check that the case shows **In progress** and that **Conversation** shows the printer update. The spare-cable note should be hidden.

Copy this result before stopping the demo. Run `git rev-parse --short HEAD` in the checkout to identify the revision you tried.

```text
Revision:
Agent found the customer's case from the queue: pass / fail
Customer saw In progress: pass / fail
Customer saw the public reply: pass / fail
Internal note visible to agent only in this exercise: pass / fail
One point of friction (or none):
```

If a step is unclear or fails, open a [GitHub issue](https://github.com/Servry/servry/issues) with the step and the expected and actual results. Do not include personal data or secrets.
