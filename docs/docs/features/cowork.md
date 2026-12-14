---
title: Cowork
description: Recurring work that Bee Flow does for you, on a schedule or when something happens, with a plan you approve and as much independence as you give it.
---

# Cowork

Cowork does recurring work for you: "every weekday at 07:30, read the supplier mail and tell me which
orders are late". You write what you want in one sentence; Cowork turns it into a task with a
schedule, and runs it as you, with your connected apps, while you do something else.

:::info[Free in Community]

Tasks for yourself are free, and so is sharing them with colleagues. Fixed steps need a licence with
automations, and letting a task ask you first needs one with approvals. See [Tiers](../licensing/tiers.md).

:::

## Start

On your first visit, Bee demonstrates a weekly digest with sample data. You can pause the introduction or play it again from the three-dot menu. Choose **Talk to Bee** or **Advanced**. Cowork remembers your choice. You can change it under **View**.

1. Tell Bee what you want done and when. Choosing an example only fills in the box. You can edit the text before sending it. Choose **Step by step** to carry your text into the setup form, or **Templates** to browse starting points.
2. Check the proposed work, the first run, the repeat pattern and the recipients. Choose **Change** on a row or **Change my request** to return to your text. If new mail starts the task, check the mailbox. When two are available, choose the one Bee should use.
3. Check how Bee will deliver the result. If your workspace supports message approval, you can have Bee show you each message first. If it cannot ask before sending, review the addresses and explicitly allow automatic delivery, or remove the recipients.
4. Choose how to start based on what your workspace supports.

**Set up and test** saves a task that waits for approval. The test can read real data. It simulates changes and delivery. If you stay on the setup screen and the current steps pass with a preview, Bee opens that preview for you to review. Check the steps, the result and any recipients before approving the first real run. You can also stop the test or leave the page and return through **Assignments**.

If setup fails, you can retry it. Editing the request before retrying replaces the unused setup. If someone has already approved the steps or the task has run, Cowork keeps it and asks you to check the assignment first.

**Turn on** and **Run now** start a task without a test. **Turn on** enables the schedule or event. **Run now** starts work immediately. The task can change data and send messages when it runs.

If you lose the connection while saving, check **Assignments** first. If you retry from the same confirmation on the web and Bee finds the saved assignment, it opens that assignment without starting another test or run. A fresh request, even with the same wording, can create a separate assignment.

The orb is still at rest. A new step brings its app icon forward briefly and then settles. With reduced motion enabled, the current step appears in a still frame. You can always read progress in the status beside the task.

Under **Apps and model**, you can limit the apps for an assignment. The picker checks your connections, access and organisation rules. A saved choice cannot grant access to a disconnected app. When you need only text, choose **Use no apps**.

For recurring work, choose **Change** on the schedule to set a later start date. Bee shows the first matching day. For example, a Friday task starting from a Wednesday first runs that Friday. Leave the optional date empty to use the next available time.

**At a glance** highlights decisions waiting for you, work in progress and upcoming runs. If only one of your assignments needs attention, select it to open the decision or failed run directly. A start time that has passed does not confirm that a task ran. Open the task to check its runs and results.

Use **Pause** to prevent future starts or **Stop** to interrupt work in progress. You can resume an assignment you paused from the same list. Check the trigger in the confirmation before choosing **Resume**. If the task needs approval, a new time or a connection, open the task to resolve that first.

Open **Assignments** at the top right to see what needs you first, then the rest. Filter by **On**, **Paused**, **Finished** or **Shared with me**. With four or more tasks, you can search by name or instructions, or by the owner of a shared task. Press Escape once to clear a search. In **Advanced** the list appears beneath Bee. **Set it up yourself**, templates, **Teamwork** and your **Cowork preferences** are in the three-dot menu. Administrators can also open **Admin rules** there.

A task always has one of these states: On, Running, Testing, Needs you, Failed, Paused, Done, Nothing to do, or
Ran (its one run ended because you stopped it).

## A task

A task opens with Bee and an input field. On desktop the steps appear beside the orb. Select one or more steps and ask Bee to explain or change them. Ask for the latest result or an earlier run to read it alongside the conversation on a wide screen.

While a task runs, **Overview** highlights the current step. The progress bar shows how many steps have succeeded. **Stop** ends this run. **Pause** puts future runs on hold.

![A supplier digest in progress. Bee has finished five steps and is reading messages in step six.](../img/screenshots/features/cowork-progress/)

You can also ask Bee to change the schedule, share the task or pause it. Bee shows the details for confirmation when the action needs your approval. Use **Overview** for the current result, **Runs** for history, **Steps** to review and test the plan, and **Settings** to change the schedule, apps or sharing.

### Settings: What, When, Uses, Sends to

Everything about one task is under the same four questions the card asked at the start.

- **What**: its name, the sentence, and a **target to track**.
- **When**: its schedule, or what starts it: by hand, on a new mail, after another task, on a webhook,
  when a row is added to a table, or when a file lands in a folder. Text that arrives from outside (a
  mail, a webhook, a file) can fill the content of what Cowork writes, never who receives it or where
  it goes.
- **Uses**: the apps, how it works (the AI each time, an agent, or fixed steps), **what it remembers**
  between runs, and its **spending limit**.
- **Sends to**: who receives the result, and one choice for when it asks you:
  **Ask me before every change or message**, **Show me each message first**, or **Don't ask** (offered
  after ten good runs). After you let the same message to the same recipient through five times, Cowork
  offers to let that one go on its own; one stop takes that away again.

To repeat every other week, choose **Every two weeks** under **When**, pick a starting date and select the days. For example, choose a Monday and select Monday and Thursday. Bee uses the first Monday and Thursday, skips the following week and repeats. Check the date of the next run and the task’s time zone before saving. Choose another time if the clocks move forward and skip the time you entered.

For a task triggered by email, check the mailbox and filters under **When**. If the previous mailbox becomes unavailable, reconnect it or explicitly choose another mailbox. Check any provider-specific filters before saving.

### Steps: fixed steps instead of AI every time

Work that is the same every time does not need an AI to work it out again. Cowork drafts fixed steps
from your sentence (read the mail, filter, look up the order table, write a draft), with an AI step only
where judgement or writing is needed. Before you see them, Cowork tests the steps itself and repairs
what it can, such as a step that would run before the step it reads from.

- The first time, you see **what the test produced** and who each sending step reaches, in plain words,
  and you choose **Approve** or **Change something**. Steps that later want to do more ask again.
- **Test, sends nothing** runs the steps on today's data without changing or sending anything. The test checks whether the AI could complete its task, just as a real run does. A completed check that finds no matching messages can be a valid result.
- **Compare with last month** runs changed steps on what the earlier runs read. It touches no app at
  all, shows per run whether the outcome is the same, and says so plainly when a run could not be
  compared.
- Work that **starts on a new mail** can have fixed steps too. It saves a draft answer to the sender in
  your mailbox; you read it and send it. It never sends an answer by itself.
- When setting up the steps does not work, Cowork does not quietly switch to another way of working.
  A card under **Needs you** says so and gives you the choice: **Try setting up again**, or **Let the AI
  work it out every run**, which you can undo.

### When something goes wrong

Open the task or ask Bee what needs your attention. Bee explains the cause when it is known and offers a next step, such as signing in again or retrying. The **Advanced** overview also lists tasks under **Needs you**.

Open **See what happened** to inspect a failed run. **Go to step** takes you to the step that reported a problem, even if a later notification was delivered. For Nextcloud Mail, the report shows recorded counts where available. You can see whether the search checked any folders and how many messages it found. Open **Original AI message** to compare the explanation with the AI's own assessment.

![The search checked two inboxes and found no messages. Step seven failed while preparing the summary.](../img/screenshots/features/cowork-report/)

**Ask Bee to fix it** prepares a message you can edit before sending. If you already have a draft, Bee leaves it in place. Choose **Review and test the steps** to check a change before running again. **Run it again** starts a real run and can repeat actions that already succeeded.

What Cowork can repair without widening what the task may do, it repairs itself, tests, and reports with
**Undo**. The raw message is under **Technical details**.

### A target to track

Give a task a target in one sentence, such as "every supplier mail gets an answer within two working
days". Cowork drafts a small check for it, made of steps that only read and count; you approve the check,
and after every run the task shows how it stands ("46 of 49 this week"), on its row and in the morning
e-mail. Public holidays count as working days.

### Spending limit

Give a task a monthly AI limit in euros; at the limit it pauses itself and tells you. Testing, comparing
and having steps made count against the limit too.

### People

- **Share** a task with colleagues of your organisation: they can see it and its runs, and one of them
  can decide its questions. It keeps running as you, and only you change it.
- **Send each result to a colleague's task**: the colleague accepts once; their task then starts after
  yours, as them, with their own connections. Only the result goes on, and at most three tasks in a row
  pass work along. **Teamwork** on the Cowork home sets this up for several people at once from one
  description ("When my supplier mails are done, Ben checks the invoices. Questions go to purchasing:
  Ben, or Lena when he is away."). It only proposes: a colleague's task joins when they accept it.
- **Save as template / Export as file**: a template lets colleagues start from your task under **Start
  from a template**. The file is signed and can be added on another Bee Flow: the signature is checked,
  what its steps may do is worked out again, and the new task starts paused, waiting for approval.
- **Give this task away**: a colleague becomes its owner and approves its steps again before it runs
  as them.

### Mail drafts per label

Open **Templates** in Cowork and choose **Prepare answers to customer mail**. The template is available
when you can select agents and use Outlook for work that runs automatically. Set up one task per label,
such as a brand, a department or a team mailbox. Each label has:

- an **agent**: its knowledge bases, tone of voice, instructions and connections are the label's. The agent
  needs Outlook at **Draft**;
- a **mailbox**: your own or a shared one;
- **which mails**: every new mail, the mails you give an Outlook category (for example "Bee"), or the mails
  you move into a folder. A category or a folder lets colleagues choose mail by mail in Outlook itself;
  Bee looks every few minutes and makes one draft per mail;
- the **instructions** every draft gets.

The draft is saved in Outlook as the answer in the mail's conversation, in the mailbox the mail arrived in.
Bee never sends it. Bee reads the earlier messages of the conversation, and is told not to state amounts,
dates or promises that are not in the mail, the conversation or a source it looked up. Figures in a draft
that the mail does not contain are listed under **Check** in the notification and in the task's **Drafts**.

When two labels would read the same knowledge base for different mailboxes, the form says so and asks you
to confirm. **Copy for another label** in an Outlook task's Drafts starts the next label from the same settings.

For this template, set the agent's Outlook access to **Draft**. An agent that can only read mail cannot
save the reply. An agent set to send replies can skip your review. Bee checks this setting and the
selected mailbox before you start. Personal and shared mailboxes need separate write permissions.
If access changes while the form is open, your instructions stay in the form.

**Try with an example mail** writes the draft the task would save, as a run of the task, without touching
Outlook. In a try the agent reads its knowledge bases only.

#### Set up a reply agent

1. In Agent Studio, choose an agent for the mailbox. Give it Outlook draft access and attach the
   knowledge bases it may use, such as the relevant procedures and service information.
2. Describe the tone, the facts a reply should contain and how to handle missing information.
   For example, answer in the language of the incoming mail, keep the greeting brief and avoid
   promising a date that you cannot verify.
3. In Cowork, open **Prepare answers to customer mail**. Select the agent and the Outlook mailbox.
   Use an Outlook category or folder to control which messages enter the task. For messages that
   still enter but need no reply, add a rule such as “Skip automatic receipts and out-of-office
   replies” to the draft instructions.
4. Try an example that should get a reply and one that should be skipped. Review the sources, tone
   and promises before approving the task. After enabling it, use a test message in the selected
   mailbox to check where the draft appears and who can review it.

### History

- **Runs**: every run, with what it did in plain words.
- **Drafts** (a task that starts on a mail): each draft with its subject and what became of it: in Drafts,
  sent as written, sent after changes, or no longer in Drafts. The status is checked in Outlook when you
  open the list; nothing of the mail or the draft is kept in Bee Flow but the subject.
- **Changes**: every change to the task, with **Restore** for an earlier version of its steps.
- **Run history check**: every finished run leaves a receipt of which steps it ran, what it was allowed
  to do, who approved it and what it did, in names and counts, never what it read or wrote. Receipts are
  signed and chained, so a missing or changed one shows; you can download the chain for an audit.
- **Delete** is in the menu at the top right of the task (**More actions**).

## Cowork preferences

Everything about you, for all your tasks:

- In **Appearance**, choose **Automatic**, **Large**, **Compact** or **Hidden** for Bee’s orb on the web.
  Automatic makes it smaller while you work. Hiding it keeps your view, steps, status and controls.
  **Follow default** uses the organisation’s choice, or Automatic if no default was set. Your choice follows
  your account across browsers.
- **E-mail me each morning what needs me**.
- **Suggest a task when I repeat a question**: when you ask the same kind of thing in chat on the same
  weekday four weeks in a row, Cowork offers once to do it for you. It keeps only which apps a chat used
  and on which weekday, never what you asked; switching it off forgets it all.

## For administrators

**Admin rules** on the Cowork home holds what applies to every task of the organisation:

- **Read-only mode** blocks new runs until you turn it off.
- **Default appearance of Bee’s orb** applies to members who follow the default. Members can override
  it at any time. This setting only affects the display.
- **Automatic fixes**: Cowork repairs a broken step by itself when the fix needs no new permission. The
  owner sees it and can undo it.
- **Apps tasks may use without asking**: an app that is off here is left out of every run nobody watches.
- **Monthly spending limit** for all tasks together: everyone sees a notice from 80%, and at 100% new
  runs are refused until you raise it or the month ends.
- **Allow "Suggest a task when I repeat a question"**: switch it off to stop it for everyone. Each person
  still has to turn it on, and you never see what it noticed.
- **Proof of each run**: check that no receipt of any task was changed or removed, and export the audit
  file.

How much a task may do without asking, and the trail of every change to a task (without what the work
says), are under **Security → Privacy Shield → Processing**.

## Privacy

A task runs as its owner and reaches only what its owner connected. What it sends without a send step
reaches its owner alone. The Privacy Shield is on for prompt runs. The morning e-mail goes only to the
owner, and the trail records who changed what, never the content of the work.
