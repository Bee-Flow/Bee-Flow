---
title: Automations
---

# Automations

:::info[Free in Community]

Building and running automations for yourself needs no licence key. Sharing an automation with a team and routing a step past a colleague for approval need Enterprise. See [Tiers](../licensing/tiers.md).

:::

In **Studio → Automations** (`/app/studio/automations`), choose what starts a
workflow and what Bee Flow should do next. A workflow can read a file from a
Nextcloud folder, ask someone to approve it and record their decision in a table.
The steps and sources available to you depend on your access.

## Try a first workflow

1. Create an automation, give it a name and choose the manual trigger.
2. Add **Edit data**. Set a field called `subject` to `Invoice received`.
3. Start a **Dry run**. Open the step on the canvas and check its output.
4. Add the next step and pick `subject` from the first step's output. Try a
   second value so you know the field follows the input.
5. Review the checklist before publishing. For a schedule, check the next
   dates in the chosen time zone. For an app event, check the selected
   account and resource. Use a test folder or calendar for the first run.

A dry run can read real data and use metered services. A test with live actions
can send messages or change data. See [Testing automations](automation-testing.md)
before using a real connection.

## Anatomy

```
Trigger ─▶ Step 1 ─▶ Step 2 ─▶ … ─▶ Step N
              │          │
              │          └─ each step is logged in `automation_run_steps`
              └─ outputs flow forward via refs ({{steps.step1.output.foo}})
```

Every step has a stable `id`, a `type`, an optional `label`, and a set of `inputs` bound to upstream values. The runner walks the DAG defined by `definition.edges`; branches and loops fan out from there.

## Trigger types

| Type | When it fires | Config |
|------|---------------|--------|
| `schedule` | A cron expression in the selected time zone. | `schedule_cron`, `schedule_tz` |
| `webhook` | An authenticated POST reaches `/api/automation/webhook/{slug}`. | Create the URL and its signing secret in the trigger's Webhook panel; see [Webhook trigger format](#webhook-trigger-format). |
| `app_event` | A connected app reports a matching event. Polling checks for due subscriptions every 30 seconds. Delivery time also depends on the provider and the queue. | Pick the event in the builder. GitHub events arrive on their own webhook and are scoped to an organisation by the secret that signs them: see [GitHub → GitHub events](../integrations/github.md#webhook). |
| `form` | A visitor submits the opening page. | Set the audience and review the questions in the form editor. |
| `manual` | A user clicks "Run now" in the UI, or calls `POST /api/automation/{id}/run`. | None. |

The next-run time for cron triggers is computed by [`server/automation/cron.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/automation/cron.js). Due jobs are claimed atomically by the runner with `SELECT … FOR UPDATE SKIP LOCKED` so multiple server replicas can share the load without double-firing.

### Watch and update a SharePoint list

1. Enable the **SharePoint** integration for the people who will use it. In **Settings → Connections → Microsoft 365**, choose **Allow reading lists** or **Allow reading and changing lists**. Microsoft asks for delegated `Sites.Read.All` or `Sites.ReadWrite.All` on your work or school account. These permissions apply to sites you have access to. Your Microsoft administrator may need to approve. Normal sign-in does not ask for either permission.
2. Use **Get site** with the site URL, for example `https://contoso.sharepoint.com/sites/Projects`. Pass the resulting `siteId` to **List lists** to find the `listId`. These read actions can run in a test. **List items** reads up to 1,000 items, 20 pages and 1 MiB. **Get item** reads a single item.
3. Pick **SharePoint → List item created or modified** as the trigger. Enter the two IDs. The first poll records a starting point and skips existing items. Later checks use the [Microsoft Graph change feed](https://learn.microsoft.com/en-us/graph/api/listitem-delta?view=graph-rest-1.0) without a public webhook. You receive the latest state of a changed item, including `itemId`, `fields`, `webUrl` and `eTag`. Deleted items are skipped. If the change history expires, check for missed updates and reactivate the trigger.
4. For an approval flow, first check that `trigger.output.fields.Status` is `New`. Request approval, then use **Update item** with the IDs and `eTag` from the trigger. Supply `{"Status":"Approved"}` as the fields on the approval branch. The version check prevents a stale approval from overwriting a later edit. The status condition keeps the update from starting another approval.

Use internal column names with text, numbers, booleans or null. **Create item** and **Update item** take a fields object. **Delete item** requires the exact version from a read. Tests simulate all three writes. Automatic retries are disabled for these actions. Check the list after a timeout before resubmitting. Use your own connection for SharePoint actions.

## Step types

The runner ([`server/core/automationRunner.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/core/automationRunner.js)) supports the following step types. Validation lives in [`server/automation/validate.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/automation/validate.js) and is the source of truth for the up-to-date list.

### Action steps

| Step type | What it does |
|-----------|--------------|
| `integration_action` | Calls a single integration tool directly (no LLM). E.g. `gmail_create_draft`, `nextcloud_deck_create_card`, `sheets_append_rows`. |
| `ai_step` | Calls an agent or a bare model with the previous step's output as input. Optional structured output (`outputSchema`) so downstream steps can reference `output.fieldName` instead of free-text. Can also limit an answer to values from a list, check it after the model replied (allowed values, numbers that must come from a source, alphabet, item counts), retry once and fall back to a safe value or a failure you can route: see [Reliable AI steps](../studio/ai-steps.md). |
| `code` | Runs JavaScript in a sandboxed worker. Useful for a quick transform between steps. |
| `http_request` | **Call a web service** sends an HTTP request with a templated URL, headers and body. See [HTTP responses and pagination](#http-responses-and-pagination) to define success, retry temporary failures or collect a list across pages. |
| `webhook_response` | **Respond to webhook** sends a fixed HTTP status and short code to the sender. See [Choosing a webhook response](#choosing-a-webhook-response). |
| `notification` | Sends one or more channels (in-app banner, Talk message, etc.). Title + body accept `{{template}}` placeholders. |

### HTTP responses and pagination

In **Call a web service → Options**, choose which HTTP responses count as successful. New steps accept 200–299. To treat a missing record as a normal result, choose **Choose status codes** and enter `200-299,404`. Other responses take the error branch or follow the automation’s error policy. **Every status** lets you route on `status` yourself. Existing steps without `acceptedStatuses` continue to accept every response until you choose a policy.

Use **Advanced → Retry policy** to inherit the automation default, never retry, or set a limit and wait. Two retries mean at most three attempts. GET and HEAD requests can retry transport errors and rejected responses with status 408, 425, 429, 500, 502, 503 or 504. When the service supplies `Retry-After`, the longer wait applies. A requested wait over five minutes ends retries. A 401 fails immediately unless explicitly accepted. New response policies disable automatic retries of write requests to prevent duplicate changes. Older steps with no response policy keep their transport retries.

For one request, `body` contains the response text. Read `status`, `ok` and `headers` for the HTTP details. Use `data` for the parsed JSON. **Read JSON automatically** checks the content type. **Always read it as JSON** also works when a service labels JSON as text. **Leave it as plain text** skips parsing. Invalid JSON leaves `data` absent. A response exceeding 1 MiB fails the step. Private addresses are blocked by default.

To collect a list, use **GET**, keep private addresses blocked, enable JSON parsing and turn off response reuse. Under **Pagination**, choose how the service points to the next page. Enter the list field (for example `data.items`) or leave it empty for a top-level array.

| Mode | Example settings | When it stops |
|------|------------------|---------------|
| Follow the next URL | List field `value`, next URL field `@odata.nextLink`. The scheme, host and port must stay the same. | The next URL field is absent, null or empty. |
| Send a cursor | Next cursor field `nextCursor`, query parameter `after`. | The cursor field is absent, null or empty. |
| Increase a page number or offset | Query parameter `offset`, starting value 0, increase by 100. Set `limit=100` under **Query** if the API requires it. | An empty page, or a shorter page if you set **Expected records per page**. |

For 250 invoices returned 100 at a time, an expected page size of 100 produces `pageCount: 3`, `itemCount: 250` and `complete: true`. Bind **Repeat for each** to `data`, the combined array. The combined JSON text is available in `body`. The final response supplies the status and headers. A retry within the run repeats only the failed page. A repeated URL or cursor, a missing list, or an incomplete result at the limit fails the step. No partial list reaches the next step. The ceilings are 100 pages, 10,000 records and 1 MiB combined. A lower record limit on the server also applies.

When a step runs once per item, each item gets its own retry limit. The result separates `succeeded`, `failed` and `skippedCount`. Open a result to inspect its `status` and any `skippedReason`. The separate `skippedItems` count reports items beyond the iteration limit. If a notification reaches one channel but the next channel fails, an automatic retry within the same dispatch resumes at the failed channel.

### Control flow

In the builder, branching and filtering are a single **Condition** step. Give it
one or more named rules; every rule becomes an output on the node. Whether it
decides about the whole run or about each item of a list is **detected** when you
wire it up — a Condition placed below a step that returns a list works through
that list, with the source already bound (override it under Advanced). What
happens to whatever matched no rule follows from the rule count: one rule keeps
the matches and drops the rest, several rules add an "otherwise" output.

The definition still uses the three types below — the editor picks whichever one
expresses what you described, and re-points the node's connections when the shape
changes.

| Step type | What it does |
|-----------|--------------|
| `condition` | One rule, deciding about the run. Outgoing edges labelled `then` / `else` (shown as *match* / *otherwise*). |
| `switch` | Several rules. Each case is its own outgoing edge, plus a `default`, so the canvas shows the routing visually. A case matches either by `value` (compared against the step's `expr`) or by its own boolean `expr` rule. With `arrayRef` set, the step works through a LIST: each row is offered to the rules (bound as `item`), and every rule that caught rows fires its branch carrying them at `output.matchesByCase.<case>`. |
| `loop` | Iterates over an array reference (`overRef: 'steps.x.output.items'`), running the inner body for each element. Item available as `loop.<itemVar>`. |
| `parallel` | Starts independent branches together. [Choose when to continue and how to handle failures](#parallel-branches). |
| `wait` | **Wait** for a duration of up to 24 hours, a date and time or a service callback. See [Saved waits](#saved-waits). |
| `stop_error` | **Stop with an error** — halts the run with a templated error message. Useful in a switch's `default` case to fail loudly when an unexpected value lands. |
| `slide` | **Slide** — one slide of a presentation as a *value*, never a file: a `title`, markdown `content` ("- " bullets with one level of nesting, a paragraph, a "\|" table, a "> " quote), optional speaker `notes`, an optional `image` (a Bee Flow storage URL or `data:` URL) and an optional `layout` (picked from the content when absent). **Visuals**: `chart` — `{type: column\|bar\|line\|area\|pie\|donut, data, labels?, values?, stacked?, unit?}` where `data` is a whole reference to rows (`{{steps.query.output.rows}}`), a "\|" table or "label: value" lines; columns are auto-detected (first text column = labels, every number column = a series) unless `labels`/`values` name them — one slide from a whole table, no loop needed. `stats` — KPI tiles, one per line `value \| label \| delta` (max 4). `layout: timeline` — the bullets become numbered steps ("Title — text", max 6). `style: accent\|dark` — paints this one slide for emphasis. Pure and cheap, so `forEach` is allowed: "one slide per row" is the shape it exists for. Output is `{slide}`. |
| `presentation` | **Presentation** — turns slides into a real PowerPoint (`.pptx`, default) or a PDF deck in the organisation's document house style and keeps the file like `generate_document` does. `slides` is the one input and takes three shapes: (1) the markdown outline an `ai_step` wrote (`{{steps.write.output.text}}` — "# " title once, "## " per slide, "- " bullets, `<!-- notes: … -->` for speaker notes); (2) a list of whole references to `slide` steps (`["{{steps.s1.output.slide}}", …]`); (3) the results of a `slide` step with `forEach` (`{{steps.<slide>.output.results[*].output.slide}}`). Output is `{fileId, filename, mimeType, size, format, slideCount, sourceHandle}` — no URL; a `form_page` download field, an approval attachment and `nextcloud_upload_file` with `sourceHandle:{kind:"ref",path:"steps.<id>.output.sourceHandle"}` (opens in Nextcloud Office) take it unchanged. In an `ai_step` outline, visuals are a ```` ```chart ```` block (`type: bar`, `labels: Q1, Q2`, one `Name: 1, 2` line per series — or JSON rows), `<!-- chart: bar -->` above a table, a ```` ```stats ```` block (`€ 1,2M \| Omzet \| +12%` per line), `<!-- layout: timeline -->` and `<!-- style: accent -->`. The **Look** section (`preset`, `accent`, `background`, `font`, `titleFont`, `coverStyle`, `tableStyle`, `logo` — an image URL, a `data:` URL or `none` —, `logoPlacement`, `footerText`, `slideNumbers`, `template: none` to skip the house-style template deck) overrides the house style's presentation settings for this deck only; the colours, the logo and the footer are templates, so an automation can take a client's brand from a record. Charts are native, editable PowerPoint charts coloured from the deck's palette; in the PDF deck they are drawn as vector graphics. `saveCopy` (with an optional `copyName` template) also keeps the deck in **Studio → Documents** as a presentation that opens in Bee Flow. Deleted after `expiresInDays` (default 7). |
| `generate_document` | **Make a document** — renders text from an earlier step into a real PDF or Word (`.docx`) file. `content` is a template, normally one reference such as `{{steps.ai_1.output.text}}`; markdown is rendered with its headings, bold, links, lists and tables intact. Output is `{fileId, filename, mimeType, size, format}` — deliberately no URL. To hand the file to a visitor, follow it with a `form_page` carrying a `download` field bound to `{{steps.<id>.output.fileId}}`; the form builds a link scoped to that visitor's session. The file is deleted after `expiresInDays` (1–90, default 7), so write it to Drive or Nextcloud as well if it has to be kept. PDFs render through the headless-browser container; without one the step falls back to a plainer built-in renderer rather than failing. |

### Parallel branches

Choose **Logic → Parallel branches** to start independent work at the same
time. Add steps to each branch, then arrange them in execution order from
top to bottom. A branch can use earlier steps in that branch and the data
entering the group. To combine results from different branches, add a step
after the group.

Under **Continue after**, choose how the group completes.

- **All branches finish** waits for each branch. A failed request or a timeout
  leaves the other branches running. By default the next step can inspect the
  status of each branch. Turn on **Fail the group if any branch fails** to
  send a single failure to the group’s **On error** connection once all
  branches finish. Completed actions stay in effect.
- **First accepted HTTP response** works with at least two branches, each
  holding one active HTTP GET. Turn off pagination, per-item processing and
  table storage. Each request has one attempt. The first accepted response
  stops the outstanding reads. HTTP 200–299 counts as accepted unless you
  configure other status codes. If none qualifies, the group fails.

For a group with ID `lookup`, the first branch’s last result is
`steps.lookup.output.branches[0].output`. Check its `status` for `success`,
`error` or `skipped`. Moving a branch changes its index. In the first-response
mode, `steps.lookup.output.winner.output` gives the winning response regardless
of which branch finished first.

### Utility nodes

These run with no LLM call and no integration tool — they exist to shape data between steps so simple workflows stay author-able by non-developers.

| Step type | What it does |
|-----------|--------------|
| `set` | **Edit data** — build an object from `{ key: bindingValue }` pairs, or work through a whole table (see below). Used to rename, default, or re-shape data. |
| `datetime` | **Date & time** — `now`, `parse`, `format`, `addDays/Hours/Minutes`, `diff`, `extract`. Single-purpose date math without leaning on the code step. Everything is UTC unless you set `timezone` (an IANA name such as `Europe/Amsterdam`): that sets the clock `format` and `extract` read, how a date without a zone (`2026-07-01 09:00`) is understood, and makes `addDays` keep the clock time across a daylight-saving change. A date that does not exist (`2026-02-30`) fails the step instead of rolling into March. A number input is epoch seconds below 1e11 and milliseconds above it; set `epochUnit` to `seconds` or `ms` to force one (needed for negative millisecond values between 1966 and 1970). Give it an `arrayRef` and it works through a whole TABLE instead: the operation runs per row with the row bound as `item` (so `input` reads `item.updated`), every row keeps the columns it already had, and the result is added as one new column. The column is named by `target`, defaulting to the `part` for `extract` (so extracting the day gives you a `day` column) and to the operation otherwise. Output is `{items, count}`. A row whose date cannot be read gets `null` there and is counted in `output.warning`; if *no* row could be read the step is recorded as **skipped** — that is the wrong column, not bad data. |
| `filter` | Drop array items that don't match a boolean expression. Reads `arrayRef`, writes `output.items`. (This is a Condition step in list mode with one rule.) |
| `flatten` | **Flatten a list**: one row for every item of a list inside a list, such as one row per attachment with its email's details. See below. |
| `limit` | **Shorten list** — take the first or last N items of an array. |
| `dedupe` | **Remove duplicates** — drop duplicates by a chosen field (or by the whole item), preserving order. A `keyField` no item carries passes everything through with a warning rather than collapsing the list. |
| `aggregate` | **Collect one field** — pluck ONE field from every item into a flat list. Reads `arrayRef` + `field`; writes `output.values` (array), `output.count`, `output.foundCount`. A field no item carries records the step as *skipped* rather than emitting a list of blanks. |
| `summarize` | **Add up or count** — `sum / count / avg / min / max` of a numeric field across items. Writes `output.result` (single scalar), `output.op`, `output.count`, `output.usedCount`. A field no item carries records the step as *skipped*, not a green `0`: a notification saying "Total: €0" is worse than no answer. |

### Flatten a list

Some lists hold a list in every item: emails with their attachments, orders with their lines. **Flatten a list** turns that into one flat table with one row per inner item, and copies the outer item's fields onto every row. It sits in the Lists group, right after Filter a list.

Example: "Search mail" then "Read many" gives 4 emails with 16 attachments each. Add Flatten a list after Read many and it fills itself in: it works through the emails, makes one row per attachment, and copies the short header fields of each email. The result is 64 rows, each with the attachment's own fields (`attachmentId`, `filename`, `mimeType`, `size`) and the email's `from`, `to`, `subject` and `date`. A Filter after it can keep only the PDFs ("Kept 8 of 64 attachments"), and "Read attachment" after that runs once per row with `messageId` and `attachmentId` mapped by name.

- **Stored as a route.** `arrayRef` is the outer list plus the inner one, e.g. `steps.read_many.output.messages[*].attachments`. Deeper routes such as `orders[*].lines[*].taxes` work too (pick them under **More options**).
- **Columns are decided when you design the step, not at run time.** The step stores which outer fields it copies and under which name (`parents[].fields`). A generic name such as `id` becomes `messageId`; a field the attachment already carries with the same value (Gmail's `messageId` and `threadId`) is not written twice; a field with the same name but a different value gets the outer item's name in front. Nothing is overwritten. Long text (`body`, `html`, anything over 1,000 characters), objects and lists of records are left out by default; **Choose fields** changes the selection.
- **Nothing disappears silently.** An email without attachments makes no row by default. The editor warns about it before the run and offers **Keep it anyway** (`keepEmpty`), which gives such an email one row with empty attachment fields. The run note says how many made no row.
- **Output** is `{ items, count, inputCount, emptyCount }`, the same `items` envelope the other list steps write, so the output table, the field picker, Filter and per-item steps work on it unchanged.
- **Size.** More outer items, or more rows, than the collection limit (10,000, or the step's lower **Max input items**) stops the step with an error that says to put a Filter or a Limit before it. Nothing is cut off silently.

The AI builder adds it with `builder_add_array_op` (`op: "flatten"`, `arrayRef` the outer list, `childField` the list inside each item, optional `keepFields` and `keepEmpty`).

### Edit data on a table (list mode)

Give an Edit data (`set`) step an `arrayRef` pointing at an upstream array and it works through the whole list instead of building one object. The builder detects this automatically when you wire it below a step that produces a list; the mode stays overridable under **Advanced**.

The presence of `arrayRef` is the platform's general "work through a list" switch — Condition, the collection ops and **Date & time** all read it the same way. In the builder you rarely set it by hand: dropping a whole COLUMN into a field (a path containing `[*]`, e.g. `steps.search.output.results[*].updated`) switches the step into list mode and rewrites the field to address the row as `item`.

- Every row gets the step's fields **added** to it, evaluated per row — the row is available as `item` (and its position as `_index`) in refs and expressions, e.g. `lower(item.email)`.
- After the per-row fields, the **table operations** run top to bottom:

| Operation | What it does |
|-----------|--------------|
| `rowId` | Number every row: `{ op: 'rowId', target: 'id', start? }` (default start 1). |
| `groupId` | Shared id for rows whose key column(s) hold equal values: `{ op: 'groupId', target, keys: ['to','subject'] }`. Case-insensitive; missing/empty cells group together; numbered 1..N in order of first appearance. |
| `rename` | Move a column: `{ op: 'rename', from, to }` (an existing `to` is overwritten). |
| `keep` / `remove` | Column projection: `{ op: 'keep'\|'remove', keys: [...] }`. |
| `sort` | Stable sort on one column: `{ op: 'sort', key, direction: 'asc'\|'desc' }`. Numbers sort numerically, text case-insensitively; missing values go last in both directions. |

The output is `{ items, count }` — the same envelope filter/limit/dedupe write, so downstream steps bind `steps.<id>.output.items` (or `items[*].<column>`).

Row rules worth knowing: rows in = rows out (dropping rows is the Filter step's job); a non-object row (a list of plain values) is wrapped as `{ value: <row> }` first; a field that resolves to nothing is written as `null`, never silently dropped; operations run in the order listed — sort **before** `rowId` numbers the sorted order, which is a feature. Column names in operations are top-level keys, like every other list step.

`operations` and the per-step `forEach` ("run once per item") cannot be combined — list mode already runs the fields per row.

## Bindings

Step inputs are not free strings — they're typed bindings so the runner knows what kind of substitution to perform. Four kinds:

| Kind | Shape | Example |
|------|-------|---------|
| `literal` | `{ kind: 'literal', value: <any> }` | Hard-coded value (`"Hello"`, `42`, `true`). |
| `ref` | `{ kind: 'ref', path: 'steps.<id>.output.foo' }` | Single dotted reference to an upstream value. |
| `template` | `{ kind: 'template', value: 'Hi {{steps.x.output.name}}!' }` | String with `{{…}}` interpolation. |
| `expr` | `{ kind: 'expr', value: 'a > 5 && b == "x"' }` | A safe expression evaluated by [`server/automation/expr.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/automation/expr.js). |

The visual builder shows refs as `‹Step Label›.foo` on the canvas instead of the raw `steps.<id>.output.foo` so non-developers can read the diagram at a glance. The raw value stays available in the inspector + on hover.

**Text matching ignores case.** `contains`, `startsWith`, `endsWith` and `includes` compare case-insensitively, and so do a switch's case values — a rule that reads "subject contains ISV" also keeps `Re: isv contract`. Use `lower()` / `upper()` when you need explicit normalisation elsewhere in an expression.

**Reading JSON text.** The expression function `parseJson(text, "path")` parses JSON text and picks a value out of it — `parseJson(steps.h1.output.body, "order.total")`, or `parseJson(item.payload, "items[*].sku")` inside a list. Invalid JSON gives `null`, never an error; already-parsed objects pass through. In the Edit data step the builder writes these for you: when upstream data contains JSON text it offers **"Pick fields from it"** with a clickable tree.

## Run lifecycle

```
queued  ─▶ running  ─▶ success
                 │
                 ├─▶ error (non-retryable error)
                 │
                 ├─▶ awaiting_approval (paused at an approval step)
                 │
                 ├─▶ awaiting_form (paused at a form page, waiting for the visitor)
                 │
                 ├─▶ awaiting_time (scheduled to resume)
                 │
                 ├─▶ awaiting_callback (waiting for an external service)
                 │
                 └─▶ cancelled (user stopped, or supersedes flag)
```

A person, a timer or a callback can resume a paused run in a child run. The Runs list shows the
whole chain as one run. `awaiting_confirm` is a legacy status: no run reaches it any more,
and older rows that carry it are shown as waiting for approval.

Run row fields (`automation_runs` table):

| Field | Notes |
|-------|-------|
| `id`, `automation_id`, `version` | The version of the automation definition that ran. |
| `user_id` | The account that owned the automation at the time of the run. |
| `started_by_user_id` | The person who started it, when recorded. A colleague with a run share can start it. |
| `submitted_by_user_id` | The signed-in person who submitted a form, when available. |
| `trigger_kind` | How the run started, such as `schedule`, `webhook`, `app_event`, `form` or `manual`. |
| `trigger_payload` | The exact payload the trigger received. Available to steps as `trigger.output.<…>`. |
| `mode` | `dry_run` (side effects simulated) or `live`. |
| `run_profile` | What kind of run this is (production, test or dry) and what it may do: which copy, real or simulated writes, who decides approvals, where form answers go, where a partial run stops. See [Run modes](automation-testing.md#run-modes). |
| `is_test` | True for every run that is not a production run. The Runs filters read it. |
| `status` | State of this run or leg of a longer journey. |
| `outcome_json` | The result shown in history. A code of `partial` flags a missed step even if the engine reached `success`. |
| `started_at`, `finished_at`, `duration_ms` | Timing. |
| `error` | Error message, if any. |
| `summary` | Short LLM-generated one-liner. |
| `parent_run_id` | The previous run for a retry or continuation. |
| `root_run_id` | Links the legs of a paused workflow to its first run. |
| `awaiting_step_id` | Identifies the approval, form page or saved wait holding the run. |
| `awaiting_step_expires_at` | Holds the scheduled time or expiry when the step has a deadline. |
| `cancel_requested` | Boolean cancellation flag. |

Step rows (`automation_run_steps`) record `step_id`, `step_type`, `attempts`, `status`, `started_at`, `finished_at`, `input_json`, `output_json`, `error`.

### Limit simultaneous runs

In **Settings → Advanced → Run at the same time**, select **Allowed at the same
time** to set **Maximum parallel runs**. Choose a number from 1 to 100. For
example, set 3 to keep a fourth live run queued until one of the first three
finishes or pauses. Leaving the field at **No per-automation limit** preserves
the usual parallel behaviour. **One at a time** uses the serial policy.

The limit applies across workers. The run log shows time spent in the queue.
A paused run releases its place and needs a place again when it resumes.
The bounded queue can hold 100 waiting starts. When it fills, a new request
receives HTTP 429 and a queued event can retry. A limit controls how many
runs execute at once. [Parallel branches](#parallel-branches) control the work
inside a single run.

### Choose how long to keep runs

For an ordinary automation, saved settings affect new live runs immediately.
Publishing is still required for changed steps. A managed UAT or Production
stage uses the settings of its deployed release.

In **Settings → Advanced → Keep runs**, choose a shorter period to preview the
number of completed runs and linked test records the next cleanup would remove.
Review the counts for golden runs, form scenarios and saved inputs. Select
**Cancel** to keep the current value or **Apply retention period** to save it.
An organisation's shorter retention period still applies. Counts can change
as more runs age out. An earlier step stays available while a later part of
the same run is waiting, queued or running. Cleanup is permanent.

### Send failures to an incident handler

1. Publish and activate a second automation with a manual start. Both automations
   must have the same owner and organisation. The handler uses owner connections.
2. As the source owner, open **Settings → Notifications → Incident handler**.
   Choose the target automation. Several automations can use the same handler.
3. In the handler, read `trigger.output.category` to decide what to do. Use
   `automationId`, `runId` and `rootRunId` from the same output to identify the
   source, the failed run and the beginning of its journey. The handler receives
   only these four fields. Error text, input and step outputs stay in the log.

The scheduler checks live production failures that occurred after setup and within
the last 24 hours. Test runs, retries and incidents themselves are excluded.
Bee Flow records delivery when it creates the handler run. A second worker
cannot start another handler for the same failure. A handler can still fail,
so check its own run history. Choosing **Off** stops future delivery. Switching
handlers starts a new reporting period.

### Images to AI

A `nextcloud_read_file` step that reads an image (PNG, JPEG, GIF, WebP and the other types OCR reads) returns the text in the image as `content`, and also a `sourceHandle`: `{ kind: "nextcloud_image", path, contentType }`, a reference to the file, never its bytes. An `ai_step` or a `data_extraction` step can bind that handle in its **Images** list (`images: [{ kind: "ref", path: "steps.<read>.output.sourceHandle" }]`, or the whole output of a read that ran once per file) to show the picture itself to the model, for questions the text alone cannot answer: a handwritten amount, a photo, a chart. A `data_extraction` step with images needs no text `source`.

Whether a picture really goes is decided at run time, in this order. When one of these holds, the step gets the text read from the image instead, and its run output says which images went and why the others did not (`_imageInput`):

1. **A dry run** never sends an image.
2. **The organisation setting** "Images to AI in automations" is off, which is the default ([Organisation settings](../admin/organisation-settings.md#images-to-ai-in-automations)). Only an organisation admin changes it.
3. **The Privacy Shield applies** to the automation. The shield finds personal data in text; it cannot do that in pixels, so a shielded run never sends a picture. The text read from it goes through the shield like any other input.
4. **The model cannot read images.** Bee Flow asks the provider's model list; a model it cannot vouch for counts as "cannot". The validator already refuses images on a step whose model tier (or, for data extraction, the extraction model) cannot read them, with the tiers that can as the fix; on `auto` it warns.
5. **The image was not read by an earlier step of the same run**, is not a PNG, JPEG, GIF or WebP, or goes over the per-step limits (`AUTOMATION_AI_IMAGES_MAX` images, `AUTOMATION_AI_IMAGES_MAX_MB` in total; see [environment variables](../self-hosting/env.md#ai-steps-and-automation-concurrency)).

The picture is loaded again as the automation's owner, through the same Nextcloud connection the read step used, and goes only into the model request. Its cost is counted like the rest of the request: providers count image tokens as input tokens, and the step files them in the usage log as it does text.

### Dry-run vs live

Every automation has two run modes:

- **Dry-run** — invoked from the builder's `Dry run` button, the AI builder, MCP, mobile or the API. Steps that have side-effects (tools that send / create / update / delete) are not actually invoked; instead the runner synthesises a sample output from each tool's declared output schema ([`server/automation/outputSchemas.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/automation/outputSchemas.js)) so the variable tree stays connected. Read-only tools and pure utility nodes execute for real. The builder's dry run pauses at approvals and form pages for you to answer; a dry run nobody watches (AI builder, MCP, mobile, API) auto-approves approvals and answers form pages with blanks, and marks both as simulated.
- **Live** — the trigger fires the automation and every step runs end-to-end. In the builder, **Run for real (sends and writes)** runs the working copy for real after a confirmation on every run; its approvals go to you, never to the configured approvers.

[Testing automations → Run modes](automation-testing.md#run-modes) lists every way to start a run and how each one treats approvals, form pages and answers.

The side-effect map ([`server/core/automationModel/sideEffectMap.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/core/automationModel/sideEffectMap.js)) is **fail-closed**: any tool that isn't on the read-only allow-list is treated as a write. New write integrations get conservative handling automatically.

## Validation flow

### Save and review a draft

Changes save automatically in order. The header shows whether your latest
edits have reached the server. Saving the working copy leaves the published
version in place. A test uses the saved working copy, subject to the
[run mode rules](automation-testing.md#run-modes).

If another tab or colleague saves first, Bee Flow keeps your changes in the
current tab. Leave it open while deciding which copy to keep.

- **Save as a separate draft**, when available, keeps your edits in another
  automation. Review its connections and settings before using it.
- **Load saved version** opens the newer copy after you confirm. This
  discards your unsaved changes.

If access changes, check your role with the owner. Closing or reloading a tab
can lose changes that the server has yet to accept.

### Check the version that will go live

The checklist links to settings that need attention and to the last test.
A test from an older version or a single step cannot verify the current
workflow. Test the entire draft again after making changes. Remove edited
samples before activation.

A shared workflow may use the owner's connections. The server checks the
owner's access to the configured apps, tools and resources. If the draft
or live version changes during review, load the current version and review
it before trying again.

## The visual builder

### Palette

Choose a step in the ribbon or use the insertion control on a connection.
The list reflects your available tools and building blocks. Search by name,
then use the arrow keys and Enter to choose a result. For an app event,
choose a connected source and event, then narrow it to a resource such as
a folder, mailbox or calendar. If a source is missing, check **Settings →
Connections** and your organisation's grants.

### Inspector

Open a step to edit its settings. You can enter a value, insert an output
from an earlier step, combine text and fields, or write an expression.
Choosing an issue takes you to the relevant trigger or step, including
steps inside a loop. A missing input, a broken reference or a disconnected
branch can each need attention.

Choose **Find a step** or press **Ctrl+F** (**⌘F** on macOS) on the canvas.
Search by name, app or step number. Switch on **Needs attention** to narrow
the results. Use **↑** and **↓** to move, **Enter** to open the step and
**Esc** to close the search. In text fields and dialogs the shortcut
remains available to the browser.

### Variable tree

The inspector's variable picker shows a tree of every output produced by every preceding step. Tools advertise their shape via [`server/automation/outputSchemas.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/automation/outputSchemas.js), so even before a first run you can pick `steps.gmail_search.output.messages[0].subject` from a typed picker rather than typing the path by hand.

### AI builder assistant

The assistant is a chat next to the canvas. You tell it in your own words what should
happen. It builds the automation with you, tests it, and tells you what is left for you
to do before it runs.

#### How it opens

- **A new automation** opens with the assistant. The empty canvas asks *What should
  happen? Tell me in your own words.* and shows three example requests; clicking one
  sends it. If you would rather choose how the automation starts yourself, the start
  cards are below, under *or start from how it begins*.
- **Studio → New → Describe it**: what you type there goes straight to the assistant of
  a new automation, which starts on it at once in **Describe it** (below). The name you
  gave becomes the automation's name.
- **An existing automation**: click **Assistant** in the header (⌘J). It opens with one
  sentence about what it sees, for example *I can see your form 'Contact' and the 2
  steps after it.*, and up to three suggestions that fit this automation. Clicking a
  suggestion sends it.

#### How should it work?

The menu under the message box asks *How should I work?* Your choice is remembered per
automation.

| Choice | What the assistant does |
|---|---|
| **Describe it** | For when you know what should happen but not how to build it. You say it in your own words; the assistant asks a few questions, writes a plan in plain words, and after your OK builds it, tests it and hands it over, using only the apps you have connected. |
| **Just advise** | Answers and gives advice. Leaves the automation as it is. |
| **Show me before changing** | Shows each change first. You decide whether to make it. This is the default. |
| **Ask, plan, then build** | Asks a few questions, writes a plan in plain words, and builds after your OK. |
| **Change it right away** | Makes the changes straight away. You can undo them. It asks at most one question, and only when it cannot build anything without the answer. |

**Check with me for big changes**: with this on, *Change it right away* still shows you a
change of four steps or more first. A new, empty automation is built without that stop.

On a new, empty automation the assistant recommends **Describe it**. Clicking it switches
this automation to that mode; the default for your other automations stays as it was.

#### Describe it, and Ask, plan, then build

Both modes work in the five stages below. The assistant waits for you after the questions
and after the plan. *Describe it* keeps to everyday words throughout (no step names, fields or
technical terms), and when your request needs an app you have not connected, it says so
in one sentence, tells you where to connect it, and offers the nearest way it can do
the job now.

1. **Questions.** At most four, each with suggested answers, the most likely first:
   where it starts, where the data comes from, who is involved, and what should exist at
   the end. Pick an answer, type your own under *Other…*, or choose *Use suggestions for
   the rest*. When your request already says all of this, it skips the questions. It
   never asks what it can already see.
2. **The plan.** A card with *The steps* (one plain sentence each), *What is needed* (apps
   to connect, tables, the people involved, a form link to share), *What I assume* and
   *How I will test it*. You can comment on a line. Nothing changes until you press
   **Build this plan**.
3. **Building.** The steps appear on the canvas. The plan is the checklist it works
   through.
4. **Test run.** It runs a test by itself, then tells you in one sentence per step what
   happened. Its test sends and writes nothing. It asks nobody either: an approval
   counts as approved and a form page stays empty, and it says so (see
   [Dry runs from the AI builder](./automation-testing.md#dry-runs-over-mcp-and-from-the-ai-builder)).
5. **Hand-over.** It saves the automation, which is not switched on yet. Its last message
   ends with *To use it: …*, and the hand-over card below it holds the buttons.

#### The hand-over card

The card is titled *Ready — saved, not switched on yet. To use it:* and shows only what
applies to this automation:

| Row | Button | When |
|---|---|---|
| Connect *app* | **Open Connections** | The automation uses an app you have not connected yet. You connect it under Settings → Connections. |
| Switch it on | **Activate** | The automation starts by itself (a schedule, a form, an event in an app). Until you activate it, nothing happens by itself. |
| Share the form link | **Copy the form link** | The automation starts from a form. Colleagues open the link after signing in; it opens for others once the automation is switched on. *Who can open it* leads to the form's Share tab. |
| Try it first | **Run a test** | Always. Nothing is sent or written; forms and approvals wait for you. |

#### What the assistant can see

- Every step on the canvas with its settings, and the step you have selected.
- Every kind of step you can add, under the same names and groups as the ribbon: *How it
  starts*, *AI*, *Logic*, *People*, *Data & documents*, *Apps* and *My building blocks*.
- The apps that are switched on for you **and** connected for you, with their actions. An
  app that is switched on but not connected yet is not shown to it at all. The same goes
  for MCP servers: a server's tools are only there once every credential it asks for
  is filled in for you.
- Your workspace's building blocks, tools from those MCP servers, your organisation's
  custom integrations, and automations that agents may call, each with the inputs it
  needs.
- Your tables, documents, agents and knowledge bases.
- The last test run: per step, which fields came back and in what shape (never the
  values). The next message builds on that instead of guessing.
- The last run of the automation, whatever started it: which steps ran and which one
  failed, with the error's code and a short message with personal data masked (never
  the values that went in or came out). When you ask it to fix something, it reads
  that run first instead of asking you to describe the error.
- A screenshot you attach, when the model you use can see images; otherwise it says so
  in one line and still reads the last run.

#### What it cannot do

- **Switch an automation on.** Activating is your decision: a running automation sends
  real mail and writes to real systems.
- **Connect an app.** You connect apps under Settings → Connections; the hand-over card
  links there.
- **See apps you have not connected.** When none of your connected apps can do what you
  ask, it says so and asks which app you want to use, or suggests another way.

### Run data on the canvas

Executing a step (▶) or pinning its output makes that data the working truth for
everything you do next: a node added below it auto-binds its source list from the
real rows, the variable pickers show real values instead of placeholders, and the
connection chips report what actually travelled ("10 records", or for a filter
"3 of 201 records"). Pins live in the automation itself, so they survive a reload;
the last run's results are re-fetched automatically when you reopen the builder.

### Coloured connections

Connections can carry a colour so a busy canvas reads at a glance:

- **Manual** — hover a connection and pick one of eight swatches (the "auto" dot
  clears it). The colour is saved with the automation and survives node moves,
  deletes (the bridged connection inherits it) and rule renames.
- **Branches** (the default lens) — each case of a Filter & Route node gets a
  stable automatic colour, so "pdf" and "word" leave the node as two visibly
  different lines, each with its own record count. Parallel lines to the same
  node fan apart instead of overlapping. Semantic ports (match/otherwise/on
  error) keep their fixed meaning colours.
- **PII** — when the org Privacy Shield applies to automations, builder test-runs
  scan step outputs and colour each line by the dominant PII *group* of what
  flows through it (Contact green, Financial orange, …). The chip tooltip lists
  the detected categories with counts — counts only, never values, and marked
  "approximate" for partial scans. Production runs are never slowed down for
  this: they only reuse what the Shield's own guards already detected.

The lens is per-user ("Lines: Off · Branches · PII" on the canvas); a manually
picked colour shows in every lens. The arrow next to the lens opens the **rules
panel**: every routing rule with its current colour (click to pin one — it
applies to all of that rule's connections at once) and the editable PII
group → colour legend, which is saved with the automation. During a run, colour
stays the line's identity — activity shows as a moving dash, a traversed
coloured line thickens, and only a failed step turns its line red.

## Organising the library

Use the search field and filters together. **Owned by me** and **Shared
with me** separate your own work from workflows a colleague shared. Narrow
the results by state, trigger or folder. **Running** refers to current work.
**Live**, **Paused** and **Draft** describe whether an automation can start
automatically. Check the last result separately.

- **List** shows the trigger, state and run times. Use a column header to sort.
- **Cards** give more space to the description.
- **Board** groups workflows by state, trigger or folder.

Ungrouped lists and cards show up to 50 results per page. Filtering and
sorting cover the full set. In grouped views, expand the group you want to
see more entries. Use **Show all automations** to clear filters.

### Sharing and access

**Use Automations** lets you build workflows in your current organisation. You also need the corresponding role on a shared workflow. Creating a draft, changing steps, running a test, and publishing each check these rights on the server. People with only **Run** access can use a published workflow without access to the builder.

| Access | What the person can do |
|---|---|
| Run | Start the published version and follow their own runs. The working copy and step configuration stay private. |
| View | Inspect the workflow and its history. A separate Run grant lets the same person start it too. |
| Edit | Change and test the working copy and start runs. |
| Owner | Manage sharing and ownership. An organisation administrator who also holds `manage_automations` here can manage it too. |

`manage_automations` alone allows access to the organisation's execution log. It does not confer ownership of the workflows. Permissions granted by another organisation do not apply here.

Direct and group shares count together. If a colleague can still run a
workflow after a direct share was removed, check their group memberships.
The owner's private builder conversation stays with the owner. Run data
that uses a starter's own connections is private to that starter.

When sharing with a large team, search for a person or group and review
their role. Filtering the list preserves the other grants. If someone else
changes the list, review the refreshed version before saving again. After
an ownership transfer, check the new owner's connections and trigger
settings before relying on automatic starts.

### When a colleague leaves

1. In **Studio → Automations**, open **Review ownership** using the people
   icon. Organisation administrators with `manage_automations` can search
   for people who own work or run a Solution stage, including disabled accounts.
2. Select the colleague. Open each personal automation or reusable Step in a
   new tab. For UAT and production, the link opens the Solution stage settings.
   The list distinguishes who owns the stage from whose account it runs under.
   For an eligible stage, [review execution permissions and transfer administration](../studio/solutions.md#run-a-stage-under-an-organisation-identity).
   Its managed copies stay together.
3. In an automation’s **Settings → Sharing**, open the access list and choose
   **Make someone else the owner**. Select an active editor in the same
   organisation. Give them **Can edit** first if needed.
4. Review the published version and any saved working changes. Bee Flow
   checks app triggers, actions, tools used by code, saved HTTP credentials
   and agents against the selected person's access. Open any separately
   referenced Steps to check their dependencies as well.
5. If a credential belongs to the departing owner, replace it even if a grant
   makes it usable today. Reconnect any missing apps. If you choose to transfer
   before resolving a warning, confirm the risk, then choose **Make owner**.
   Recheck the event trigger and test the workflow with the new owner.

The check never runs steps or transfers secrets. It checks access at that
moment. A provider can still reject an expired token or a request that needs
extra permissions. When manual starts use each starter’s own connections,
the check covers the owner used for automatic starts.

### Folders

The sidebar groups automations into **folders**, shared across the organisation,
so everyone sees the same names. A folder can hold **subfolders**: use the folder
icon on a folder row to make one, drag a folder onto another folder (or onto the
loose list, for the top level) to move it, or use its **Move** button. Drag an
automation onto a folder to file it, or use **Move to folder…** in its right-click
menu. Which folders are open is remembered per person; nothing about your own view
leaks to colleagues. A folder cannot go into itself or one of its own subfolders,
and folders nest at most eight levels deep by default (`AUTOMATION_FOLDER_MAX_DEPTH`,
0 for no limit).

Removing a folder **never deletes the automations in it** — they move back to
the top of the list, and its subfolders move up one level. That is deliberate: a folder is org-wide, so it can easily
hold automations belonging to people you cannot see, and "tidy up the sidebar"
must never be a way to destroy someone else's work.

## Find repeating work

The **Find repeating work** tab (next to *All automations*, *Templates* and
*Runs*) looks at your own recent work and points out what you keep doing by
hand, so you can turn it into an automation. It only reads, it runs only when
you press **Scan my recent work**, and nothing is built without you.

### Sources

The scan reads four groups of sources over the last 90 days. Each one is a
tile you can switch off; the choice is remembered in your browser. A group with
nothing connected shows a **Connect** link instead.

| Source | Read from | Kind |
|--------|-----------|------|
| **Mail** | Gmail, Outlook, Nextcloud Mail | Live: the mailbox is read at scan time |
| **Calendar & meetings** | Teams and Google Meet imports, Nextcloud Talk recordings in Meeting Notes | History Bee Flow already keeps |
| **Files** | Nextcloud Files, OneDrive, Google Drive | Live |
| **Bee Flow activity** | The tools you called yourself in chat, and the documents you uploaded to a knowledge base | History Bee Flow already keeps |

An optional **Focus** (for example "invoices") narrows what the scan looks for.

### What is read

Only metadata, and only your own:

- **Mail**: the subject, the date, whether you received or sent it, whether it
  had an attachment, and whether it looks like a newsletter. The sender's
  domain is replaced by a pseudonym for that scan (`d1`, `d2`). Message
  bodies, previews, addresses and names are never read into the scan. Gmail is
  capped at 200 received and 200 sent messages, Outlook at 200 per folder
  (Inbox and Sent Items), Nextcloud Mail at 100 per mailbox.
- **Files**: the file name, when it appeared or changed, and a key for its
  folder that does not reveal the folder's name. Only files you created or
  changed count; folders and deletions are skipped.
- **Meetings**: a key for the meeting series, the title and how long it took.
  Meetings you chose not to import are left out.
- **Bee Flow activity**: which tool you called and when, from chats you ran
  yourself. Calls made by an automation, dry runs and the scan's own reads are
  left out. Documents count only when you uploaded them, not when a connector
  synced them.

Every subject, file name and title becomes a **template** the moment it is
read: numbers, dates, references, e-mail addresses and links turn into
placeholders (`Invoice <n> from <domain:d1>`), and the Privacy Shield's
detector masks names and organisations. When the detector is not installed,
every capitalised word that could be a name is masked instead. The raw result
is dropped right after this step. Every live read of an app goes through the
Privacy Shield's checks and is logged in the egress ledger as `pattern_scan`.

### How a pattern is found

Finding the pattern is not left to the AI. Bee Flow counts what repeats: how
often (at least 4 times, on at least 3 different days), how steadily (daily,
on weekdays, weekly, every two weeks, monthly), which steps follow each other,
and roughly how much time it takes you per month. Time is always a range, and
it says whether it was measured from your own chat sessions or estimated. With
less than two weeks of history a pattern is marked as an **early signal**.
Patterns you already automated are left out.

### What the AI sees

Only de-identified patterns: the template with its placeholders, the app ids,
the counts, the rhythm, the weekday counts, the time range and the suggested
steps. No message text, file content, name or address reaches the model, and
the request passes the [Privacy Shield](./privacy-shield.md) first. The AI only
writes a title, one sentence on why, and the prompt for the builder. Any number
it adds that the pattern does not hold is removed, and if the call fails each
pattern gets a plain title instead.

### Pattern cards

Each card shows the rhythm ("Pattern · Weekly · Mon 09–10"), how often it
happened, in how many weeks, the time it takes per month, the apps involved, a
strip with the count per weekday, the template, and a preview of the
automation (trigger, then up to three steps). **Why this ranks here** lists
the reasons behind its place in the list.

- **Build this** opens the builder and sends the pattern, so the assistant
  starts building right away.
- **Adjust first** opens the builder with the text filled in but not sent.
- **Not now** hides the pattern for 30 days.
- **Not repetitive** asks why: *These are not the same task* ranks that group
  lower next time; *I prefer to do this myself*, *This is already automated*
  and *Bee should not look at this* hide it.

Hiding can be undone for a few seconds. Feedback is stored against the
pattern itself, not against the AI's wording, so it holds on the next scan.

Results and feedback are **personal**: a colleague never sees your scan, even
in the same organisation. Only templates and numbers are stored, scans are
removed after 30 days, and deleting a user removes theirs. When a scan finds
nothing, **Suggest ideas instead** runs the older idea mode: the AI looks
through your connected apps (behind the same Privacy Shield checks) and
suggests automations. Those are marked as ideas, because nothing was measured.

## Moving an automation between installs

**Export JSON** in an automation's right-click menu downloads a portable envelope:

```json
{ "format": "beeflow.automation", "schemaVersion": 1, "exportedAt": "…",
  "automation": { "title": "…", "description": "…", "triggerType": "…", "definition": { … } } }
```

It is an allow-list copy, and what it leaves behind matters as much as what it
carries. Never exported: the row's ids, your user and organisation, the
**builder conversation** (the entire AI chat that produced the automation),
pinned step outputs (captured live data), the saved manual-trigger sample
payload, and webhook or form tokens — those are credentials, and they live in
their own tables. Saved HTTP credentials are cleared too: the id names a row in
*this* workspace's vault, so carrying it elsewhere is meaningless at best.
Every removal is reported back to you when you export.

**Import** (the ⬆ button beside `+`) always creates a **new draft** — it never
overwrites an existing automation. Step ids are re-keyed on the way in, per graph,
so importing the same file twice gives you two independent copies rather than
two documents fighting over one set of steps. Anything the file needs and this
install lacks — a missing integration, a reusable Step it calls — comes back as
a warning rather than a refusal, so you can connect what is missing and then
activate.

Choosing a recognised OpenAPI document via **Import JSON file** opens its
own review screen. Selecting the file does not create a draft.

### Reuse operations from an OpenAPI document

Choose **Import → Import OpenAPI operations** and select a local
[OpenAPI 3](https://spec.openapis.org/oas/v3.1.1.html) or
[Swagger 2.0](https://spec.openapis.org/oas/v2.0.html) JSON file. The browser
reads up to 1 MiB and 1,000 operations. Select up to 20 at a time. Review
the public HTTPS base URL and every selected path for embedded secrets.
The address you confirm applies to **all** selected operations, including
those with their own server overrides. Only the resulting private block
definitions go to Bee Flow. The preview makes no requests to the API.

Each block has a typed input for each scalar path or query parameter. A JSON
object or array request takes one `body` input. The outputs are `status`,
`data` and `body`. For example, `GET /orders/{id}` takes `path_id`.
The HTTP step encodes each mapped URL value and rejects empty or relative
segments. A status outside 200–299 fails the step. Check credentials in
**Authentication**, test with a sample and publish the block when ready.

Local component references work. The preview skips operations it cannot
represent safely, including external references, custom header or cookie
parameters, file uploads and callbacks. It leaves out examples, defaults,
descriptions, security schemes and scripts. Inspect the skipped count before
you continue. Test reads can contact real services.

### Other workflow tools

File imports from n8n and Power Automate are disabled in this release.
The existing n8n integration for calling workflows is unaffected.

{/* Restore this guide when WORKFLOW_IMPORTS_ENABLED ships.

**Import → Import from n8n or Power Automate** (Enterprise) previews each
workflow before you choose which drafts to save. Every draft starts manually.
The report lists each source step by number, its dependencies, the connectors
to reconnect and whether you need to review or rebuild the step. The numbers
follow the file order. The import leaves out source names, credentials,
scripts, request addresses, headers, bodies and pinned examples. Remove
sensitive data before uploading files to your Bee Flow server.

- Use an [n8n workflow export](https://docs.n8n.io/workflows/export-import/)
  in JSON. Single-item workflows can retain direct field mappings such as
  `={{ $json.amount }}`, simple boolean and numeric conditions and the
  true and false branches. Check field types, record counts and both branches.
- For Power Automate cloud flows, use a workflow JSON file,
  [solution ZIP](https://learn.microsoft.com/en-us/power-automate/export-flow-solution)
  or [non-solution package ZIP](https://learn.microsoft.com/en-us/power-automate/export-import-flow-non-solution).
  The preview recognises connector families and dependencies. A simple
  Compose action reading a trigger field can become a field mapping.
- HTTP steps keep the method. Enter the endpoint, inputs and authentication
  yourself. Unsupported steps stop the run at their position. For graphs
  with joins, unsupported branches, nested controls or special failure
  handling, the importer provides an inventory and a single stop step.
  Rebuild the graph before continuing.

Uploads accept up to 20 workflows with up to 200 nodes each. JSON files can
be up to 8 MiB each. ZIP archives can be up to 10 MiB, 1,000 entries and
32 MiB unpacked. The preview saves nothing. After saving, resolve or
acknowledge the open items and run a successful dry run of the current
version. Compare outputs against the original with the same test data.
Switch off the old trigger before activating a replacement.
*/}

**Import from Windmill** (Enterprise)
converts Windmill flows into inactive drafts with a migration report. See
[Import from Windmill](automations-import-windmill.md).

## Three worked examples

### 1. Inbox triage every 10 minutes

- **Trigger** — `schedule`, cron `*/10 * * * *`, tz `Europe/Amsterdam`.
- **Step 1** (`integration_action`) — `nextcloud_mail_search` for messages newer than `trigger.last_seen_at` tagged `urgent`.
- **Step 2** (`condition`) — `steps.search.output.messages.length > 0`. Else branch ends.
- **Step 3** (`ai_step`) — Inbox-Triage agent, prompt: *"Summarise these emails. Highlight any with action verbs in the subject."* `outputSchema: { summary, urgentCount, items }`.
- **Step 4** (`integration_action`) — `nextcloud_talk_send_message` to `#triage`, body: `"{{steps.ai.output.summary}}"`.

### 2. Sort an intake folder with AI

- **Trigger** — `event`, Nextcloud "file added in `/Intake`".
- **Step 1** (`ai_step`) — Document-classifier agent. `outputSchema: { type: 'invoice|contract|report|unknown', urgency: 'low|high' }`.
- **Step 2** (`switch`) — on `steps.ai.output.type`, branches: `invoice` → `nextcloud_move` to `/Facturen`; `contract` → `/Contracten`; `report` → `/Rapporten`; `default` → `/Onbekend` + a Talk notification.
- **Step 3** (in the `invoice` branch) — `condition`: `steps.ai.output.urgency == 'high'`. Then branch creates a Nextcloud task plus an in-app notification.

### 3. Daily standup digest at 09:00

- **Trigger** — `schedule`, cron `0 9 * * 1-5`.
- **Step 1** (`integration_action`) — `nextcloud_deck_list_changes` for boards in `automation.config.boards` since 18:00 yesterday.
- **Step 2** (`aggregate`) — pluck `assigneeUid` across the changes into a flat list.
- **Step 3** (`ai_step`) — Standup-Digest agent groups the list per assignee and renders Markdown.
- **Step 4** (`integration_action`) — `nextcloud_talk_send_message` to `#standup`.

### Generated-media patterns

Image, video, audio, and transcription tools all return a file URL. Wire that URL into a downstream Drive upload, Gmail attachment, Talk message, or Notification.

```
ai_step (subject)  ─▶  generate_image (prompt: subject)  ─▶  notification (body: {{steps.img.output.url}})
```

## Available actions

Every integration the chat assistant can call is also an `integration_action` step. Highlights:

- **Nextcloud** — Files, Calendar, Contacts, Deck, Talk, Tasks, Notes, Mail, Activity, Notifications, Status.
- **Google** — Gmail, Calendar, Drive, Docs, **Sheets**, **Slides**, Contacts, Keep, Groups, Maps.
- **Microsoft** — Outlook (full + read-only), Calendar, OneDrive, Contacts.
- **Generated media** — `generate_image`, `generate_video`, `elevenlabs_tts`, `elevenlabs_music`, `elevenlabs_sfx`, `transcribe_audio`.
- **DevOps & collab** — GitHub, YouTrack, SignRequest, Fireflies, Gamma.
- **Data & search** — Web Search, Knowledge-base search, Webpages.

Full list: [Integrations](../integrations/index.md).

## Saved waits

Add a **Wait** step to the main flow. Choose **Duration** for a short delay of up
to 24 hours. Choose **Date and time** or **External callback** to save progress
in the database and release the worker. Place a saved wait outside loops, parallel
branches and flowlets. Dry runs skip the delay.

- **Date and time** uses the time zone shown in the editor. Bee Flow saves the
  instant in UTC. A date in the past continues immediately. The scheduler checks
  for due runs every ten seconds and picks up overdue waits after a restart.
- **External callback** waits between one minute and 30 days. If no valid reply
  arrives before the deadline, the run ends with `callback_expired`.

Open the waiting run under **Runs** to see its deadline. **Cancel wait** stops
the run and invalidates its token. Resuming creates one continuation from the
saved steps and the original workflow version.

Webhook headers are available only during the initial request. If you need a
non-sensitive value such as a correlation ID after a pause, copy that field
with **Edit data** before the pause. Refer to the saved step output afterwards.

A Studio app button shows the wait without firing its completion effects.
An app sequence can use `result.status` to branch on `awaiting_time` or
`awaiting_callback` and keep `result.runId`. The output stays empty while
waiting. The automation resumes on the server independently of the app.

### Connecting an external service

For example, a signing service can call back when a contract is ready. Set
**Call a web service** to POST to a fixed HTTPS address you trust. Connect its
single success path directly to the callback wait and select **Send the next
wait’s callback URL and token**. This sets **Successful HTTP responses** to
**Only 2xx responses**. Each delivery sends a fresh POST, and a response such
as 409 fails the step. Configure Bee Flow's public HTTPS address on
the server first. The service receives `X-BeeFlow-Callback-Url` and
`X-BeeFlow-Callback-Token`. Bee Flow keeps only the HTTP status of this
request and refuses redirects. The service should finish that request before
calling back so the wait can start.

An editor can also open a waiting run and select **Create new callback token**.
Copy the URL and token while they are visible. Creating another token immediately
invalidates the previous one. Treat the token like a password and keep it out of
URLs, log messages and callback data.

Send an HTTPS POST to the callback URL with the token in the Authorization
header. A callback can include a flat object of strings, numbers, booleans and
null values under `data`. The JSON body may contain up to 16 KiB.

```bash
curl -X POST "$CALLBACK_URL" \
  -H "Authorization: Bearer $CALLBACK_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"data":{"approved":true}}'
```

Later steps can read `steps.wait.output.resumedAt` and, for this reply,
`steps.wait.output.data.approved`. Replace `wait` with the actual step ID.
HTTP 202 confirms the continuation was saved. HTTP 404 means the wait or token
is unavailable, expired or already used. If the callback arrives before the
wait is ready, Bee Flow replies with HTTP 503. Wait for the number of seconds
in `Retry-After` and try again with the same token before the deadline.

## Webhook trigger format

A webhook trigger gets its own URL and signing secret. Create them in the
trigger's **Webhook** panel in the builder, or with
`POST /api/automation/{automationId}/webhook` (see the
[REST reference](../api/rest.md#automations)). The URL ends in a random slug,
not in the automation's id. By default every request is signed; a caller that
cannot sign can use a [header token](#callers-that-cannot-sign-a-header-token)
instead.

```http
POST /api/automation/webhook/{slug}
Content-Type: application/json
X-BeeFlow-Nonce: <a fresh random value for every request>
X-BeeFlow-Signature: sha256=<hex>

{"order":"1042","status":"paid"}
```

The signature is an HMAC-SHA256, keyed with the webhook secret, over the
nonce, a newline and the JSON body:

```text
X-BeeFlow-Signature: sha256=hex(HMAC_SHA256(secret, nonce + "\n" + body))
```

- **Sign the bytes you send.** The server checks the signature over the
  request body exactly as it arrived, so a pretty-printed body is fine as
  long as the signed text and the sent text are the same bytes. (It also
  accepts a signature over `JSON.stringify(parsedBody)`, the form older
  senders used; a request without a JSON body is checked as `{}`.)
- **Add a timestamp when you can.** With `X-BeeFlow-Timestamp: <unix seconds>`
  the signed text becomes `nonce + "\n" + timestamp + "\n" + body`, and the
  request is refused when the timestamp is more than five minutes from the
  server's clock. A captured request then stops working on its own, before
  the nonce check.
- **Use every nonce once.** A nonce is remembered per webhook for at least 24
  hours, and a repeat is refused. A random hex string per request is enough. The maximum length is 1,024 bytes.
- **The secret is shown once**, when the webhook is created or rotated.
  Rotating (`POST /api/automation/{automationId}/webhook/{slug}/rotate`) keeps
  the URL and gives a new secret. The previous secret keeps working for a
  changeover period (one hour by default, `AUTOMATION_WEBHOOK_ROTATION_OVERLAP_SECONDS`;
  `0` makes it stop at once), so you can move the sender over without a gap.
  The answer and the webhook row say until when (`previousValidUntil`). Deleting the webhook makes
  the URL stop accepting deliveries.

Use **Test with sample data** in the builder to check the steps before sending
a real event. An editor can also call `POST /api/automation/{automationId}/webhook/{slug}/test`
with `{"triggerPayload":{"order":"1042"}}`. Use a JSON object or array of up to 256 KiB,
without credentials or personal data. The sample appears in test history. The dry
run enters the saved draft at that address's trigger and simulates writes. Reads
may use real connections. The sample never contacts the webhook URL or verifies
the sender's signature.

To verify a sender before publishing, choose **Test with a real request** and
then **Create test address**. Bee Flow saves the draft and issues a separate
URL and credential for that trigger. The test uses the same authentication
method as the permanent webhook. Give the sender the temporary credential or
use **Copy test as cURL** to try it yourself. Keep credentials out of the
request body and use fictitious data.

The address accepts **one valid request within ten minutes**. An invalid
signature leaves the address available. An accepted delivery starts a dry run
on the saved draft and returns HTTP 202 with `{"accepted":true,"test":true}`.
Writes are simulated. Reads can use real connections. Select **Refresh** and
open **Recent deliveries** to find **Test accepted** and its run. A test does
not update the production address's last use.

Use **Revoke test address** to close the test early. Changing the saved draft,
renewing the permanent secret, deleting the webhook or issuing another test
address invalidates the old one. A new test always has a new credential.

The **Copy as signed cURL** button next to a webhook gives this recipe with
the URL and the secret filled in and an empty `{}` body (it works while the
secret is on screen, right after you create or rotate the webhook):

```bash
BODY='{"order":"1042","status":"paid"}'
NONCE=$(openssl rand -hex 16)
SIG="sha256=$(printf '%s\n%s' "$NONCE" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $2}')"
curl -X POST "$URL" \
  -H 'Content-Type: application/json' \
  -H "X-BeeFlow-Signature: $SIG" \
  -H "X-BeeFlow-Nonce: $NONCE" \
  --data "$BODY"
```

The same from Node.js:

```js
const crypto = require('node:crypto');

const body = JSON.stringify({ order: '1042', status: 'paid' });
const nonce = crypto.randomBytes(16).toString('hex');
const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(`${nonce}\n${body}`).digest('hex');

await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-BeeFlow-Nonce': nonce, 'X-BeeFlow-Signature': signature },
  body,
});
```

### Choosing a webhook response

By default, Bee Flow acknowledges a delivery with HTTP 202 after saving the
run. To tell a sender whether an incoming order passed a check, place a
**Condition** after the webhook trigger. Add **Respond to webhook** on each
path in the main flow. For example, return HTTP 200 with the public code
`order_checked` for a valid order and HTTP 422 with `order_invalid` otherwise.

- Choose status 200, 201, 202, 204, 400, 409 or 422. Status 204 has no body.
  Other responses contain only the configured code, for example
  `{"code":"order_checked"}`. Use 1–64 ASCII letters, numbers, dots, dashes
  or underscores. The code is public and literal. Keep secrets out of it.
- Bee Flow uses the first response reached within two seconds of saving the
  run. Queue time counts. If the run pauses, fails or misses this deadline,
  the sender gets the default HTTP 202. Test runs only preview the response.
- The response leaves the rest of the flow running. Put writes on the valid
  path only. Some senders retry requests after a 4xx response. A delivery can
  therefore be **Accepted** in the log while the sender receives HTTP 422.
  Check the step's `output.sent` to see if it answered the HTTP request.

### Webhook delivery statuses

The default responses and errors are listed below.

| Status | `error` | Meaning |
|--------|---------|---------|
| 202 | | `{ "accepted": true, "automationId": "…" }`. The server has committed a run. It may still be queued. Follow the outcome in Recent deliveries or the run history. |
| 400 | `Invalid JSON body` | The body is not valid JSON. |
| 401 | `Delivery not accepted` | The address did not accept the delivery. One answer for every reason: no webhook at this address (never created, or deleted), a missing header, a signature that does not start with `sha256=` or does not fit the secret and the bytes sent, or a timestamp more than five minutes from the server's clock. |
| 401 | `Replayed nonce` | The delivery was signed correctly, and this nonce was already used on this webhook. |
| 409 | `Automation is not active` | The delivery was signed correctly, and the automation is a draft or switched off. |
| 409 | `This webhook does not have a live trigger.` | The published version has no webhook trigger with the requested ID (`trigger_not_live`). |
| 409 | `This webhook cannot start a run now` | The owner, address or live automation can no longer start this run (`start_refused`). |
| 503 | `Could not confirm a run` | The start was not confirmed (`start_unconfirmed`). Retry with the same nonce and body. |
| 413 | `Request body too large` | The body is over the server's JSON size limit. |
| 429 | `Too many requests …` | More than 120 requests a minute to one webhook, or 300 a minute from one IP address (the defaults of `AUTOMATION_WEBHOOK_RPM_PER_SLUG` and `AUTOMATION_WEBHOOK_RPM_PER_IP`; `0` switches a limit off). A `Retry-After` header says when to try again. |

Serial workflows take one event or webhook run at a time. A busy workflow
waits up to `AUTOMATION_CONCURRENT_WAIT_MS` (default five minutes). A timeout
is visible as a cancelled run. Within each worker, the oldest local waiter
checks the database slot and wakes on a local release. Other workers can
acquire the slot between arrivals. The fallback polling interval is
`AUTOMATION_CONCURRENT_POLL_MS` (default five seconds). A queued event stops
if the workflow is paused or changes owner before it acquires its slot.
When strict ordering matters across replicas, include a sequence number in
your event. Different workflows can execute concurrently.

A run and its nonce are saved in one transaction. If the connection fails before
you receive a response, retry using the **same nonce**. If necessary, sign again
with a fresh timestamp. A duplicate gets `401 Replayed nonce`. Creating a new nonce
instead could start the work twice. Without a nonce, token mode cannot detect a retry.

The answer to the sender is deliberately short. The owner reads the reason in
the builder: every webhook row has **Recent deliveries**, with for each
delivery when it arrived, what became of it (accepted, signature not accepted,
timestamp outside the window, nonce used before, automation not active,
trigger not published yet, or start unconfirmed) and the size of the body.
Accepted deliveries also show the linked run and its current status while
its history is available. The log contains no body or request headers. It
includes a SHA-256 fingerprint for authenticated deliveries. A webhook keeps its newest 100 deliveries, for at most 30
days (`AUTOMATION_WEBHOOK_DELIVERY_LOG_MAX`,
`AUTOMATION_WEBHOOK_DELIVERY_RETENTION_DAYS`). `GET
/api/automation/{automationId}/webhooks` returns the same list per webhook as
`deliveries`.

In the run, the JSON body is `trigger.output`, so a step reads the example's
order number as `{{trigger.output.order}}`. A few request headers ride along
at `trigger.headers.<name>`, lowercased with dashes turned into underscores:
`content-type` (as `trigger.headers.content_type`), `user-agent` and custom
`x-*` metadata such as `x-correlation-id`. The server excludes BeeFlow
headers, `Authorization`, cookies and common credential and forwarding headers.
Keep secrets out of custom metadata. The combined metadata is limited to 8 KiB.

### Callers that cannot sign: a header token

Some systems can only send a fixed secret in a header (monitoring tools, some
CRMs). For those, create the webhook with **Callers prove themselves by → A
token in a header** in the Settings panel's Webhooks, or with
`{"authMode": "header_token"}` in the body of
`POST /api/automation/{automationId}/webhook`. The answer holds the token once,
as `secret`; the server keeps only its SHA-256. The caller sends it in a
header, never in the address:

```http
POST /api/automation/webhook/{slug}
Content-Type: application/json
Authorization: Bearer <token>

{"order":"1042","status":"paid"}
```

`X-BeeFlow-Token: <token>` works as well when the caller cannot set
`Authorization`. A token in the query string is ignored, so such a request is
refused.

A header token is weaker than signing, which is why signing stays the default:

- whoever sees the token (in a log, a proxy, a screenshot of the sender's
  settings) can send deliveries of their own, with any body;
- a captured request can be sent again. Send an `X-BeeFlow-Nonce` with a fresh
  value per request when the caller can: a nonce that was used before is then
  refused, as for a signed request.

The mode is fixed per webhook. A signature does not open a header-token
webhook and a token does not open a signed one. Rotating, the changeover
period, the rate limits, the answers and **Recent deliveries** work the same;
a wrong or missing token shows there as *Token not accepted*.

## Tier limits

- **Community** — the automation builder and scheduled agent runs, private to the person who makes them. No tier sets a cap on the number of automations.
- **Enterprise** — adds the collaboration layer: sharing automations across a team, approvals and projects.
- **Full** — same as Enterprise for automations.

The feature flags behind this are in [Licensing → Tiers](../licensing/tiers.md#feature-flag-names).

## Where to next

- [Studio overview](../studio/index.md) — where automations live in the UI.
- [Integrations](../integrations/index.md) — every action a step can call.
- [API → REST reference](../api/rest.md) — programmatic creation.
- [Admin → Compliance](../admin/audit-and-compliance.md) — exporting run logs.
