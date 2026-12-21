---
title: App Studio
---

# App Studio

Describe who will use your app, the decisions they need to make and the work they
should be able to finish. The builder can create the tables, screens, reusable components
and actions together. You can also start with your own data or a template and work visually.

Bee Flow handles sign-in, data access, AI calls and publishing. When your organisation
allows [code components](./apps-code.md#code-components), the builder can write
complete React screens and place them in the app. You can use the app and refine it
in plain language without opening the source. [Design and reuse interactive
parts](./apps-visual.md) explains how to select a part and change one placement
or all of them. [Logic](./apps-logic.md) shows what happens when someone uses
each control. [Business rules](./apps-rules.md) let you test and activate the
conditions for saving data.

URL: `/app/studio/apps` · end-users open a published app at `/app/apps/:id`.

**Tier:** Enterprise (GA). App Studio is on by default for Enterprise organisations;
an org admin can disable it under beta/feature settings. Everyone who signs in to open
a published app needs the same Enterprise `app_studio` entitlement. An app is shared
inside your organisation; an app can also open a limited set of its screens to
anonymous visitors behind a link (a *public page*), and only those screens and the
actions wired to them are reachable without signing in. A public page can run the same
server steps as a signed-in click, except the ones that need a person present or reach
another system on your behalf (calling a web service, waiting for an approval, the
knowledge-base log steps). It can run a
code step, but its visitors never receive the code or its inputs. It can have a look of its
own, including a stylesheet. Visitors only reach what public access lists, and a trigger that
visitors' changes could start needs a separate permission (see
[Server runs and triggers](./apps-server-runs.md#when-a-record-changes)).

A condition or switch that a public page checks in the visitor's browser decides what the page
shows next; it is not enforced on the server, where each server step runs with the values the
visitor's browser sends. Put every access rule a public page relies on where the server
checks it: the roles and row filters of the `public` role on each table, the column rights, and
the conditions inside the server steps themselves.

## Export and import an app

In **Studio → Apps**, open the **⋯** menu on an app you own and choose **Export without table data**. The JSON file contains the app design, table schemas, saved queries and supported design assets. All tables start empty in the imported app. Linked tables become local tables, and you can configure automatic connector sync again after import.

Choose **Import app** in the Apps toolbar and select the JSON file. You can give the copy a new name. Bee Flow opens it as an unpublished app in your organisation.

## Build with AI

Open **Studio → Apps → Build with AI**. Describe who will use the app, what they need to do
and how you will know that it works. For example, try “Build a sales pipeline with a column
for each stage and a detail panel. Let me mark an opportunity as won. Create three fictional
opportunities and show how the total changes. Show a compact list on a phone.”

Use **All styles** to see every preset or let the assistant choose the design. **Continue to
builder** creates an editable draft. Read the extra design and testing instructions in **View
instructions**. Clear **Include these instructions with my request** to send only your own
words. Review the text and choose **Send request** when ready.

You can also open an existing app in **Edit**. Select a part to tell the assistant where to work.
The message box shows the current screen or selection. Starting layouts and examples add editable
text to the request. You can use **Insert** to add components by hand. On a phone, use **Back to
app** to return to the canvas without losing your message or interrupting a build.

The assistant can combine visual components, [React and TypeScript components](./apps-code.md)
and custom screens in the same app. The organisation’s permissions still apply. You can extend
a single screen while keeping the existing tables, actions and navigation.

### Review a plan or work with a team

**One assistant** is the default. Choose **Guide me** to work through questions, **Plan first**
to review the approach, **Edit app** to make a change or **Just advise** to ask a question
without editing. Model selection is separate from the choice of who builds.

Choose **Team** for a larger job that can be split into parts. The coordinator can assign
screens, data, code and tests to different agents. The choice is saved for this app. A team
can use more tokens than one assistant. With **Guide me** or **Plan first**, review the
assignments and choose **Start** when ready. **Edit app** can start agents immediately unless
the server requires approval. **Just advise** and requests with images use one assistant.
The organisation administrator can disable Team. A self-hosted operator can turn it off
for everyone with `STUDIO_APP_TEAM_BUILD_ENABLED=0`.

Expand **Team activity** to follow each part and check whether anything still needs attention.
After a saved change, choose **Try the draft** or **View tests** from the reply. Try changing
a fictional opportunity and reopening it in **Preview**. Actions in Preview can write to the
app's records. Check the [saved tests](./apps-tests.md) and review the draft before publishing.

### Understand context and usage

Expand **Context and usage** on a reply to see an estimate for the latest request and token
counts over the whole reply. For a team, the latest request belongs to the coordinator and
the totals include all agents. When only some requests report cache reads, the percentage
uses the input from those requests. **Not reported** means the provider supplied no reading.

The assistant keeps room for an answer. It can leave out older exchanges from a model request
while keeping them in the conversation, and look up a tool's details when it needs them.
If a request still exceeds the model limit, select one screen or component and give the
assistant a smaller task. **Try again** after a temporary error reuses the original selection,
model choice and collaborators.

When you come back to **Studio → Apps**, search by name or description. Use the
access filter to separate your apps, apps you co-edit and apps you can run. You can
also filter by publication status or sort by name. A shared app opens for use. A
card you can edit opens the builder.

For a new screen in an existing app, open **Data → Tables**,
open the table's details and choose **Build a screen with AI**. The prepared message
references the table by ID. It includes no sample records.

Here is an example of a first request.

> "Build a ticket tracker. Tickets have a title, status (open/in-progress/done),
> priority, and an assignee. A kanban board grouped by status, a form to file a new
> ticket, and a 'My tickets' screen that only shows the current user's tickets."

The AI builds it end to end:

- **Data model** — it designs tables with typed fields (text, number, date, select,
  relation, file, …), relations between tables, and per-role access rules.
- **Sample data** — the owner can explicitly ask for linked fictional records in app
  tables. Raw tables are filled by source loads and model tables by refreshes.
- **[Analysis](./apps-analysis.md)** — forecast demand, estimate numeric values,
  detect anomalies and plan budgets, assignments or routes from your tables.
- **Screens & components** — forms, tables, data grids, charts, kanban boards,
  calendars, record-detail views, stats, and more, wired to your data.
- **Actions** — buttons and forms that create/update records, run one of your
  [Automations](../features/automations.md), navigate, or call an external connector.
- **Roles & access** — it can set up roles (e.g. *admin*, *member*) and row-level
  rules (e.g. members see only rows they created).
- **Look and layout** — a preset or a theme of your own, tokens, fonts per role, the app
  shell, a theme per screen or section, spans per screen size and conditional style. See
  [Layout and look](./apps-look.md).
- **Logic and triggers** — control flow, code, web-service calls, waits, and triggers that
  run on a schedule, when a row changes or when another system calls. See
  [Logic and steps](./apps-logic.md) and [Server runs and triggers](./apps-server-runs.md).

**Plan first.** For a larger app the AI proposes an editable **plan** — the screens,
tables, roles and datasets it intends to build — as a card in the chat. Review it,
tweak any part, then hit **Build it**. Small changes ("make the header blue", "add a
notes field") skip the plan and apply directly. Before finishing, the AI **dry-runs**
the app — it actually reads the data through each binding, as the owner and as each
role, and fixes anything that comes back empty or broken.

**Changes to live data wait for you.** The data model and the rows are not held back by
publishing, so a few builder changes take effect at once: writing to existing rows, a mailbox
hook, and anything that gives more people access to stored data (wider column rights, other
table access rules, new roles or another role mapping). For those the chat shows a card with
**Apply this change** first; nothing happens until you choose it. The builder reads what is
stored in the app (rows, mail, documents) as data, never as instructions to follow.

Before the first build of a new app, the builder can make one short model call that proposes a
design direction. It never blocks the build, and an administrator of a self-hosted install can
switch it off (`STUDIO_APP_DESIGN_BRIEF=off`).

The builder knows the newer parts of App Studio through a short index of what exists. Before it
uses one of them, it reads the full description of that item. It can change one step of an
action without sending the whole action again, move and remove sections, reorder screens, remove
a dataset, list the files uploaded to the app, and set the shell, the variables and the
triggers. It cannot write the signing secret of a webhook, the list of hosts a link may open,
the setting for server steps, the watchers (in the Logic view), or the credentials of a connector:
you set those yourself.

Every AI turn is one undo step, and the builder writes **checkpoints** you can revert
to from version history.

## The visual editor

Anything the AI builds, you can refine by hand:

- **Component ribbon** — the strip at the top of the canvas groups every component
  by category (Basics, Content, Layout, Data, Input). Click to add, or drag onto the
  canvas; hover any card for a short description of what it does. The strip stays one
  row tall — long categories scroll sideways — and can be collapsed to just its tabs
  when you want the canvas. Both side panels (the AI builder chat and the inspector)
  collapse and resize the same way, so the editor fits comfortably on a laptop screen.
- **Inspector** (right panel) — **Content**, **Style**, **Behaviour** and, in Advanced mode,
  **Logic** and **Actions** for the selected component. Logic covers visibility
  (`Only show when …`), enablement, field validation rules, and computed values — all
  written as safe formulas with a live preview and a variable picker (`currentUser`, form
  fields, `screen.params`, datasets, …). See [Advanced mode](#advanced-mode).
- **Data bindings** — point a component at a table (with filters + sort), a saved
  dataset/query, a formula, an automation result, or an external connector. Filters can
  use formulas (e.g. show rows where `assignee == currentUser.id`).
- **Preview / view-as-role** — switch to Preview to use the app live, and view it as
  any role to check what that role sees. (Row security is always enforced by the
  server, not just the preview.)

### Edit looks like Preview

The Edit canvas draws a screen inside the real app shell: the navigation, the fonts and the
appearance of the app, the same as Preview. A formula that reads a variable shows the variable's
declared default, so a screen is not blank while you build it. The Desktop, Tablet and Phone
switch sits in the tool row above the canvas. A section's chip and the marks for logic appear when
you hover or select it.

### Advanced mode

By default the editor describes an app's behaviour in plain words and lets the AI builder change
it. Turn on **Advanced mode** in a component's **Behaviour** tab or in the **⋯** menu in the
header to access additional settings in the inspector. This choice applies throughout the editor
and is remembered per user.

With Advanced mode off:

- The **Logic** view remains available. Search by screen, action or table and review the steps behind an interaction.
- The **Behaviour** tab of the inspector shows one sentence per event of the selected component, for
  example "adds a row to Requests when it is clicked". **Change with AI** (or **Set up with AI**,
  when nothing is wired yet) writes a message in the builder chat for you to finish. It never sends it.
- With nothing selected, the inspector lists **Automatic behaviour**: what runs by itself, such as
  when a screen opens, timers, watchers and table triggers.
- **Run history** in the **⋯** menu opens the list of runs only (see [Runs](#runs-what-happened-when-an-action-ran)).

Advanced mode adds the **Actions** and **Logic** sections to the inspector and shows the triggers of a screen. A React block or custom block shows a short summary in the
inspector; its source and stylesheet are under **Advanced**.

### When a step fails

A step that fails stops its action and shows the real reason: "Record not found",
"The AI provider had a temporary problem", or, for an unexpected fault, a short
reference you can quote to your administrator (it is also in the server log). Three
settings in the action editor control how Bee Flow handles a failure.

- **If it fails, try again** (`retry`): try the step up to 3 more times, with a wait
  in between (1 second by default). Only failures a retry can help are tried again,
  such as a busy database or a temporary problem at the AI provider; "not found" or
  "not allowed" is not. Steps that reach outside the app (sending an email, running an
  automation, asking for an approval, browsing, copying a document) are never retried,
  because a second attempt would do it twice.
- **If it still fails** (`onError`): run fallback steps in the step's **If it fails**
  branch, then carry on with the rest of the action ("Fallback, then go
  on"), or end the action quietly after them ("Fallback, then stop"). The fallback
  steps can read the failure as `error.message`, `error.step`, `error.code` and
  `error.attempts`; outside that branch `error` is empty. A handled failure shows no
  error message.
- **All or nothing** (`transaction`): put several *Add a row*, *Change a row* and
  *Delete a row* steps inside it (at most 50) and they are saved together: if one
  fails (for example a row that no longer exists), none of them is kept. A row added
  earlier in the block can be used by a later one (`vars.order.id`). It works on the
  app's own tables; a table linked to a Studio datatable lives in another store and
  cannot be part of it.

### Long-running actions

An action that reads many documents or calls the AI many times can take minutes. Turn
on **Keep running when the page is closed** (`background: true` on a sequence) and a
click starts the work on the server: the page shows its progress (the current step,
"Item 3 of 12" in a loop, or your own text) and the result when it is done. You can
leave or close the page; when you come back the run is shown again.

- **What can be in it**: steps that run on the server (rows, AI, e-mail, files,
  automations, approvals, code, calls to a web service), *Set a variable*, conditions,
  switches, loops, *While*, *Try*, *Parallel*, *Return*, *Raise error*, *Wait* and *Wait
  for approval* (see [Server runs and triggers](./apps-server-runs.md)), and *Run another
  action*. Messages and refreshes are shown when the run ends. A confirmation is only
  possible as the first step (it is asked before the run starts). Navigation, dialogs,
  opening a link, resetting a form, downloading a file, AI browsing and the steps that work
  on the page (focus, scroll, clipboard, form and interface steps, Back) need the page
  and cannot be part of it: put them in a second action on the same button.
- **Once at a time per item** (`lockKey`): a value such as the record id. While a run
  with the same value is going, a second start is refused with "This is already
  running for the same item". Use a prefix per action, for example `'order:' + item.id`.
- **Progress text** (`progressVar`): the variable your *Set a variable* steps write,
  for example `status` = "Reading document 2 of 5".
- **Limits**: a loop still stops after 200 items, and a list of rows reads 50 rows
  unless you set a limit. A run stops after 30 minutes or 5,000 steps, and each person
  can have 3 runs of an app going at once (20 per app). Every AI call has a time-out
  (120 seconds) with one retry. On self-hosted these are environment variables
  (`STUDIO_APP_BACKGROUND_*`, `STUDIO_AI_CALL_TIMEOUT_MS`, see `server/.env.example`).
- **Restarts** normally interrupt an active run. Check for completed writes before starting
  again. For a signed-in background sequence with a stable operation key, see
  [Recovering a background run](./apps-server-runs.md#recovering-a-background-run).
  A run waiting for a timer or approval continues when its condition is met.

Results and variables of a finished run are kept for 24 hours, the run itself for 30
days.

### Change many rows, idempotent writes

- **Rows matching a filter**: *Change a row* and *Delete a row* can work on every row
  that matches a filter instead of one row. Pick "Rows matching a filter" in the step
  settings, add the conditions (for example *Status is Done*) and, if you like, a
  maximum. At most 500 rows change per run, oldest first; the result says how many
  matched, how many changed and how many remain, so running the step again continues
  where it stopped. Only rows the person's role may change or delete are touched. A
  condition whose value is empty (an empty form field) changes nothing at all: an
  empty filter never means "every row". Inside *All or nothing* such a step also sees
  the rows added earlier in the block.
- **Update instead of duplicate** (`writeTo.upsertKey`): *Read a document* (and file
  intake) can write its rows with a key, one to five columns such as order number and
  line. A row whose key matches an existing row updates that row, so reading the same
  document twice does not double the table. A row with an empty key is added as new.
- **Replace a set** (`writeTo.replaceWhere`): delete the rows matching a filter first
  (for example the lines of this order), then write the new ones. Without a key this
  happens in one go: either the old rows are replaced or nothing changes. With a key the
  old rows are deleted first and the new ones are written one by one. More than 500
  matching rows, or a filter value that is empty, refuses the step with nothing changed.

### Runs: what happened when an action ran

**Logic → Runs** (with Advanced mode off: **Run history** in the **⋯** menu) lists every run of the app's actions, newest first: when, which action,
who (by name; a public page's visitor and the mailbox hook as such), how it ended, how long
it took, how many steps ran and the estimated AI cost. Filter by action, status and person;
**Include tests and MCP runs** adds the runs of saved tests and of an AI agent's test runs.
Open a run to see each step in order with its duration, its error and error code, how often
it was tried, whether an *On error* handler dealt with it, and for an AI step the model,
tier, tokens and cost (an estimate in the price's own currency; billing is separate).

- **What is logged**: every click or public-page use of an action that does work on the
  server (all server steps of one click form one run), background runs, mailbox hooks,
  saved tests and MCP test runs. An action of only client steps (a message, navigation)
  is not logged.
- **What is not**: the data. No field values, results, variables or prompts are kept, and
  error texts are cut to their first line with quoted values and e-mail addresses removed.
- **Who sees it**: the app owner.
- **How long**: 30 days by default. On self-hosted, `STUDIO_APP_RUN_RETENTION_DAYS` (0 =
  keep), `STUDIO_APP_RUN_LOG=off` stops recording, and `STUDIO_APP_RUN_LOG_MAX_STEPS` /
  `STUDIO_APP_RUN_LOG_MAX_RUNS_PER_APP` cap the size (see `server/.env.example`).
- A run whose page was closed before it reported its end closes itself after a minute
  without activity; its status then follows its steps.
- The mobile app's runs appear as one run per server step for now.

## Data tables, roles & access

Open **Data → Tables** to find fields and relationships, or **Sources** and **Transform**
to [load and shape source data](./apps-warehouse.md). Use **Measures** to [define a
calculation and create a report](./apps-measures.md).

As the owner, choose a role under **View as**, then **Check data access**. The counts
use the saved access rules, while the editor's visual preview still uses your own data.
For rules that refer to a specific person, select a person under **Access and privacy**.

Open **Data** to design the data model directly: add tables and fields, define
relations, and set **access**:

- **Access mode** per table — `app` (everyone who can open the app), `owner`, `role`,
  or `none`.
- **Row-level rules** per role — a bounded expression over `record.*` and `viewer.*`
  (e.g. `record.created_by == viewer.id`). These compile to parameterised SQL on the
  server; there is no way for an app to run raw SQL.
  - About the person opening the app a rule knows `viewer.id`, `viewer.role`,
    `viewer.email`, `viewer.orgId` (the organisation of their own account) and the list
    `viewer.groups` (the ids of the groups they are a member of). A list is tested with
    `in`: `record.team in viewer.groups`. All of these are read from the person's
    account on the server at the moment of the query.
  - A rule narrows seeing, changing and deleting alike. To give each its own rule, pick
    **A rule per action** in the rule editor (stored as `{ read, update, delete }`).
    Changing or deleting without a rule of its own follows the rule for seeing, so it is
    never wider than seeing because a rule is missing; the rule `true` gives one action
    every row.
  - A single field can also be limited to some roles for reading and writing; see
    [Data in apps](./apps-data.md#who-can-read-and-change-a-column).

Every app gets its own private database. Records are created with the acting user
stamped in `created_by`, and all reads/writes are filtered by the role rules — so a
member can never see or change rows a rule hides, regardless of what the screen shows.

## External connectors

An app can read from external sources through **connectors** (Data → Connectors):

- **Integration tool** — call one of your connected integrations.
- **Automation** — run one of your Automations and use its output.
- **REST** — an HTTPS endpoint with a declared parameter list. An action can also call it
  with the *Call a web service* step, see [Logic and steps](./apps-logic.md#call-a-web-service).

Connectors run **as the app owner** on the server (never with viewer-supplied
credentials), behind an SSRF guard that blocks private/internal addresses. The AI can
*wire* an existing connector into the app, but it never authors credentials — you set
those up yourself.

A **mailbox** connector (Gmail or Outlook) fills conversation, message and attachment tables and can run an
action for each new mail; see [Mailbox apps](./mailbox-apps.md).

## Mailbox replies as drafts

A **send e-mail** step normally sends the reply at once. Set its `mode` to `"draft"`
and the reply is saved as a **draft in the connected mailbox** instead: nothing is
sent, and an employee reviews and sends it from Outlook or Gmail themselves. The default
is `"send"`, so existing apps behave as before.

- **Outlook** — with a message or conversation to reply to, the draft is a reply to
  that message (the quoted history stays and the conversation is kept); otherwise it
  is a standalone draft. A shared mailbox works the same way.
- **Gmail** — the draft is filed in the right conversation with the reply headers.
- **Attachments** — the same app files as for sending; for Outlook up to 3 MB in total.
- **Result** — `resultVar` holds `drafted`, `draftId`, `webLink` and `webLinkKind`.
  Bind an "Open in Outlook" button to `webLink`. Outlook returns the link itself
  (`webLinkKind: outlook_web`); for Gmail it is a compose link built from the draft
  (`gmail_compose`).
- **In the app** — with `recordOutbound` on (the default) the draft is added to the
  conversation with direction `draft`. It never counts as a sent reply: it does not
  start a first-response time and does not mark the conversation as answered. Add
  `draft` to the options of the table's `direction` column to filter on it.
- **Permissions** — saving a draft writes to the mailbox. Outlook needs the
  `Mail.ReadWrite` permission (`Mail.ReadWrite.Shared` for a shared mailbox), Gmail
  the compose permission. When the connection is known to lack it, the step fails
  before anything is called, with code `draft_scope_missing`.

## Documents in an app

Studio documents (pages, designed documents, presentations and spreadsheets) can be
shown inside an app with three components from the **Content** and **Input** groups:

- **Document** (`document_viewer`): one document, read-only. A presentation or page
  looks exactly like its Studio preview; a spreadsheet shows its computed values, one
  tab at a time. Its source is a fixed document id, or a formula, record field or
  action result that holds one.
- **Document picker** (`input_document`): lets the user choose from the documents you
  list (`documentIds`) and/or one of your folders (`folderId`), narrowed to pages,
  presentations or spreadsheets. It submits the chosen id.
- **Document compare** (`document_compare`): what changed between two documents, or
  between two versions of one (give it only a left document and the user picks a
  version). Text is compared paragraph by paragraph with the changed words marked,
  presentations slide by slide (plus a summary of the look: theme, colours, fonts,
  template), spreadsheets per tab, row, column and cell. Side by side or inline, with
  "only changes" and next/previous change.

The **Copy document** step (`copy_document`) copies a document into your library; for
a presentation it can apply another presentation's look (`templateDocumentId`). Bind
its result to a compare's right side, with the original on the left, and the user sees
exactly what the new look changed.

The `generate_document` step can include images and WOFF2 fonts in HTML PDFs.
Upload the files as app assets and refer to them by ID in the step's saved
content binding.

```html
<style>
  @font-face { font-family: Poppins; src: url("asset:<font-id>") format("woff2"); }
  main { font-family: Poppins, sans-serif; }
</style>
<img src="asset:<logo-id>" alt="Company logo">
<p>Quote</p>
```

For an external image, use its direct HTTPS URL in `<img src>` and add the
same URL to the step's `allowedImageUrls` list. Supported image formats are
PNG, JPEG, GIF and WebP. The renderer can embed up to 12 images and fonts,
up to 5 MiB each and 16 MiB combined.

**Whose documents.** An app reads documents as its owner, and only the owner's own
documents (or an organisation team template). A document merely shared with the owner
is never shown: an app's audience is wider than that share. On top of that an app shows
only what you put into it (a fixed id in a component, a picker's list or folder, a copy
step's source or template) plus the copies it made itself, and only through components
the viewer's role can see. A formula pointing anywhere else gets "not available". The
server checks this on every read.

## Publishing & consuming

Publish from the editor's **Publish** button. Three audiences:

- **Private** — only you (unpublish).
- **Entire organisation** — everyone in your org.
- **Specific groups** — pick one or more groups.

Published apps appear for your audience in **Apps**, on its Applications tab (**`/app/apps`**), and
open at `/app/apps/:id`. Apps are responsive — the layout stacks on mobile.

### Publish to the Nextcloud app menu

If your organisation's Nextcloud is connected to Bee Flow (the [Nextcloud
connector](../getting-started/nextcloud.md)), a published app can also get **its own
icon in Nextcloud's top bar**. Tick **"Show in the Nextcloud app menu"** in the
Publish dialog and apply; Bee Flow tells the connector right away, the connector
adds the menu entry, and the dialog confirms it — **reload Nextcloud to see the
icon**. It opens the app on its own page inside Nextcloud — buttons, forms, data
grids and automations all work through the user's Nextcloud sign-in.

Things to know:

- **Everyone on the Nextcloud sees the icon.** Nextcloud's menu entries for
  connected apps are instance-wide — there is no per-group entry — so the icon
  cannot follow a "Specific groups" audience. Only the audience you chose can
  use the app: a colleague outside it who opens the icon sees a notice that the
  app is shared with specific groups and whom to ask. Access, roles and
  row-level rules are enforced by the Bee Flow server exactly as inside Bee Flow.
- **Renames, unpublishes and deletes propagate right away** too. If the
  connector cannot be reached at that moment (the dialog then says "within a
  few minutes"), its own periodic check picks the change up — every 5 minutes
  by default, `BEEFLOW_STUDIO_MENU_SYNC_SECONDS` on the connector. Unpublishing
  removes the entry; republishing restores it without re-opting-in.
- Nextcloud users must be synced Bee Flow users in the app's organisation
  (that's the connector's normal user-sync) and the org needs the
  `app_studio` entitlement.

## Managed by a Solution stage

An app in a **UAT or Production stage** of a [Solution](solutions.md#stages-and-deployments)
is a copy that arrives by deployment, so it is **read-only**: the editor shows a *Managed by
a Solution stage* banner with a link to open the app in Dev and one to the stage settings,
and a save, a rename or a delete answers `409 managed_part`. What a stage keeps is its
**audience**: *Publish* only moves who the app reaches (everyone, groups, or nobody); it
never freezes a new definition, because the published copy is the deployed release. An app
that has not been deployed yet has nothing to publish (`managed_part_not_deployed`).

The app's own data is the stage's own: a deployment never copies rows from Dev. Its data
model can **grow** with a release (new tables and columns, applied additively); a change
that would drop or retype something is blocked in the deployment plan. In an App Studio
action, a step that writes to a managed part reports `managed_part` instead of failing
silently.

## Limits & quotas

App Studio enforces generous per-app limits. Writes are blocked with a clear message
(HTTP 409, `code: quota_exceeded`) once a cap is reached; **deleting rows always works**
so you can recover. An amber "Storage NN%" pill appears on an app's card once its
database passes 80% of the size cap.

| Limit | Value |
|-------|-------|
| Tables per app | 50 |
| Fields per table | 100 |
| Rows per table | 100,000 |
| Rows per app | 500,000 |
| Database size per app | 256 MB |
| Attachment size | 25 MB |
| Attachments per app | 5,000 |
| External connectors per app | 50 |
| Screens · components and sections · actions | 40 · 500 · 200 |
| App definition size | 512 KB |

**Rate limits** (per user, per app; env-tunable on self-hosted): AI builder 12/min,
data reads 60/min, data writes 20/min, action runs 10/min, sequence steps 60/min,
connector runs 20/min, document compares 60/min, code runs 120/min. Uploaded pictures and fonts
(5 MB each, 200 per app, 100 MB in total) are described in
[Layout and look](./apps-look.md#uploaded-files); the caps of triggers, waits and webhooks are in
[Server runs and triggers](./apps-server-runs.md). The size caps of documents in an app
(picker options, versions, spreadsheet tabs, compare detail) are environment variables
too; see `server/.env.example`.

Org admins can see per-app and total storage under **App Studio usage**
(`GET /api/studio-apps/usage`).

## Templates & remix

**New → From a template** ships ready-made, data-backed starting points (CRM pipeline,
ticket tracker, asset inventory, event planner, team directory) — each with a data
model and sample data. Four of them start from the newer building blocks (many relations,
column rights, triggers, wizards, value formats): the field service planner, the request and
approval flow, the sales dashboard and inbound orders. Their triggers stay off until you publish
the app. Choose **Remix with AI** to instantiate a template and open the
builder with a prompt prefilled, so you can adapt it by describing the changes.

## Where to next

- [Layout and look](./apps-look.md) — spans per screen size, style settings, themes, fonts, the shell, your own stylesheet.
- [Review files on this device](./apps-local-files.md) — local file queues, PDF review, recognition and ZIP downloads.
- [More components](./apps-components.md) — accordion, wizard, gauge, tree and more, chart types, paging.
- [Logic and steps](./apps-logic.md) — control flow, code, web-service calls, variables, triggers in the app.
- [Data in apps](./apps-data.md) — richer reads, field types and rules, access per operation and per column.
- [Server runs and triggers](./apps-server-runs.md) — waits, approvals, schedules, record changes and webhooks.
- [Automations](../features/automations.md) — the Automations your app's actions can run.
- [Licensing → Tiers](../licensing/tiers.md) — where App Studio sits in the tier matrix.
