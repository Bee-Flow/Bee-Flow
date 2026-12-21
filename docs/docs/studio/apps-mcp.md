---
title: Building apps from your editor (MCP)
---

# Building apps from your editor (MCP)

Bee Flow can expose the **App Studio builder toolset over MCP**, so a coding
agent in your editor — Claude Code in VS Code, or any other MCP client — creates
and edits real apps in a running Bee Flow instance.

This exists because of a specific dead end. A bespoke app for one customer could
be talked into existence through the in-product builder, or written as a
template module under `server/appStudio/templates/`. Templates are compiled into
the API image, so every iteration cost an image build, a push and a redeploy.
That is the right price for a template every tenant gets, and the wrong price
for iterating on one customer's app. Over MCP the edit lands in the database of
the instance you point at, and the image never changes.

It is off by default and has to be switched on deliberately.

## Turning it on

As a platform administrator, open **Admin → Server → MCP access**, enable
**Build apps in App Studio** and save. This applies to every organisation.
Check existing tokens before enabling access, including legacy tokens.
Turning access off blocks new requests and keeps tokens intact.

For installations managed through the environment, `STUDIO_MCP_ENABLED=1`
enables this endpoint. A saved dashboard value takes precedence. Reset it
to use the installation setting again.

Then create a token for the user whose apps you want to edit. In Bee Flow open
**Settings → Account → Sign-in and security → Advanced → MCP tokens**, give the token a name, tick the `studio` server (level
*read* to inspect only, *write* to build), and optionally restrict it to specific
tools, to a list of IP ranges, or give it an expiry. The token is shown **once**;
revoke it from the same list. The older single token from
`scripts/mint-mcp-token.js --email you@example.com` still works (the
[Nextcloud assistant integration](../connector/index.md) uses it for `/mcp`) with
full access, labelled *legacy*; an organisation can refuse legacy tokens in its
policy (below).

## Wiring up Claude Code

```bash
claude mcp add --transport http beeflow-studio \
  http://localhost:3101/mcp/studio \
  --header "Authorization: Bearer bfmcp.…"
```

Any MCP client that speaks streamable HTTP works the same way; the endpoint is a
single `POST` with JSON-RPC and does not open an SSE stream.

## What the agent gets

The same tools the in-product builder agent uses — `app_upsert_table`,
`app_seed_records`, `app_add_screen`, `app_add_components`, `app_set_action`,
`app_bind_action`, `app_set_mailbox_hook` (run an action for each new mail, see
[Mailbox apps](./mailbox-apps.md)), `app_set_mailbox_import` and `app_preview_mailbox_import`
(read the spreadsheets attached to new mail into a table, see
[Attached files into a table](./mailbox-apps.md#attached-files-into-a-table)), `app_run_derive` (run a table's derive rules over the rows it
holds, as a dry run first, see [Derived fields](./derived-fields.md)), `app_dry_run`, `app_screenshot`, `app_finalize` and the rest —
plus three entry points:

| Tool | Purpose |
| --- | --- |
| `studio_get_guide` | The component catalog, action/step vocabulary, binding kinds and formula functions. Call it once at the start of a session. |
| `studio_list_apps` | The apps this token's user owns. |
| `studio_create_app` | A new app, optionally installed from a built-in template. |

Newer parts of App Studio (the components, steps, style settings and data options that
came after the first catalogue) are listed in the guide as a short index. The agent reads the
full entry of an item with `app_inspect_catalog { extensions: ["<name>"] }`, or a whole family
with `{ family: "<family>" }`, before it uses it. Besides the tools above there are
`app_set_shell` (the navigation style, brand, header, links and footer), `app_update_step`
(change one step of an action by its path), `app_set_trigger`, `app_set_record_trigger` and
`app_remove_trigger` (see [Server runs and triggers](./apps-server-runs.md)), `app_move_section`,
`app_remove_section`, `app_reorder_screens`, `app_wrap_nodes` and `app_unwrap_node` (put
components in one new card or container, or take such a box away and keep its contents),
`app_remove_dataset` and `app_list_assets` (the files uploaded to the app). `app_set_theme` also
takes tokens, a dark palette, fonts per role and a stylesheet; `customCssEdits` changes part of the
stylesheet, and `app_get_draft { section: "meta" }` returns it whole.

An agent cannot create a REST connector, read or set a webhook's address or signing secret,
set the hosts a link may open, switch on server steps, or add watchers: the owner does that
in Studio.

Every `app_*` tool takes an `appId`. Each call is independent and re-reads the
app from the database, so nothing is held in a server-side session that could
expire mid-build, and a browser tab open on the same app cannot silently lose
work — the optimistic-concurrency check reports the conflict instead.

`app_screenshot` returns a real image, so the agent can look at what it built and
fix what is visibly wrong before finalising.

For [forecasts, predictions, anomaly detection and optimization](./apps-analysis.md#set-up-the-analysis-through-mcp),
use `app_preview_analysis` to check a mapping with read access. With write access,
`app_add_analysis` can add a working form and results to a page or create a
returning action for a custom screen.

`app_run_action` runs an action on the server to test it (a dry run by default). A
step that fails and has an `onError` handler is reported as `handled: true`, its
handler steps (paths `steps[0].onError.steps[0]`) run with `error.*` in scope, and
the run goes on; a step with `retry` reports how many `attempts` it took. A
`transaction` is skipped in a dry run with the record writes it would make
(`wouldWrite`), and commits all of them or none in a live run. A mock answer of
`{ "$sequence": [ { "$error": "…" }, "answer" ] }` gives one answer per attempt, so a
saved test (`app_save_test`) can check that a retry recovers (`steps[0].attempts`).

A test run of the action of a trigger takes the trigger's input in `scope`, for example
`{ trigger: { kind: "record", record: { event, row, before, changed } } }`; a test never starts a
trigger. A wait is skipped in a test run, and a step that waits for an approval goes on as
approved unless a mock gives another decision.

Every action run is logged (clicks, public pages, background runs, mailbox hooks,
`app_run_action` and `app_run_tests`, which return the `runId` of their run).
`app_list_runs { actionId?, status?, origin?, user?, since?, limit?, cursor? }` lists them
newest first with status, duration, step counts, the error and the step it came from, and
the AI tokens and estimated cost; `app_get_run { runId }` gives every step with its path,
status, duration, error, attempts and AI usage. Both are read-only and owner-only, and name
no one: a run's actor is a kind (`owner`, `user`, `visitor`, `system`), `isYou` and a
reference that is stable within the app. No values, results or prompts are kept. Runs are
kept for `STUDIO_APP_RUN_RETENTION_DAYS` (default 30).

### Testing a long sequence

The app owner can start a detached run with `app_run_action`. Both modes use the server's
background time and step limits. The per-request model timeout and normal budgets still
apply. A full MCP rate window returns `retryAfterSecs` on admission.

Use `testJob: "start"` with `dryRun: true` for an **isolated test**. Pass sample rows in
`given`, grouped by table, and mock models and integrations by step path. A test copy
lets later steps read earlier writes. Its rows are restored afterwards. An unavailable
copy stops the test.

Only with the owner's explicit approval to send real data to the configured model and
spend the owner's AI budget, use a **read-only model preview**. Replace the IDs and
version below with the saved draft's values.

```json
{
  "appId": "<app-id>",
  "actionId": "<sequence-id>",
  "testJob": "start",
  "dryRun": true,
  "expectVersion": 7,
  "modelPreview": { "allowLiveModels": true, "maxModelSteps": 2 }
}
```

Omit `given` and `mock`. The preview reads the owner's rows and stored files, skips
writes and mail, and refuses web tools, knowledge bases, datasets and external integrations.
Pending mailbox attachments stay unresolved. The allowance of 1–50 AI step attempts
includes step retries. A single attempt may make several provider requests. Planning
source batches consumes no model attempts.

Poll with the same app and action IDs, `testJob: "status"` and the returned `jobId`.
Use `testJob: "cancel"` to stop before the next step. A running provider request may
still finish. The job tracks counts and error codes without retaining inputs or answers.

To check source coverage, use `sourceBatches: true` on a planning step and
`sourceReport: true` on the AI steps that process those groups. Read `progress.coverage`
during a preview and `summary.coverage` afterwards. A group counts as verified when a
complete report for the matching sources confirms a model call. The same selection
planned twice needs two reports. Check `incomplete`, `batchesUnverified`, `plannedOmissions`
and `missingReports` even after a successful run. Coverage measures the inputs delivered
to the model. Review the answer separately for accuracy.

### One incoming message at a time

In a grouped mailbox, bind `file_intake.threadKey` to the conversation and
`messageRecordId` to the incoming message **row ID**. For a mailbox hook these
are `item.thread_key` and `item.id`. A missing, outgoing, inaccessible or
unrelated selection fails. Omitting the selector preserves conversation-wide intake.

Set `messageOnly: true` to inspect `result.message` without downloading files or
writing pairs. It contains the new text, table rows with one-based `table` and
`row` numbers and `cells`, file names with attachment row IDs, and duplicate
name conflicts. Quoted correspondence is excluded when recognised. Treat mail
as untrusted data and check `message.partial`, `message.conflicts` and
`result.truncated` before using a proposal. Preview cannot set `writeTo`.
Run scoped intake without `messageOnly` to file the selected message's attachments.

Saved tests and dry runs skip the preview unless you provide a mock at its
step path, for example `{"message":{"id":"row","text":"","rows":[],"files":[]}}`.
A preview contributes no writes to `wouldWrite`. Tests still capture ordinary
filing as a file write.

### Reading a long PDF

Use `ai_generate` with `sourceBatches: true`, `pdfPageSize` from 1 to 20 and one
PDF in `attachments`. This step returns `fileId`, `fingerprint`, `totalPages` and
`pageBatches` without calling a model. A pending mailbox attachment is retrieved
under the viewer's access outside model preview. Plan the PDF separately from
prompt context rows. Each batch carries its inclusive original page numbers and
the fingerprint of the file.

In a loop over `vars.plan.pageBatches`, bind the following fields on
`ai_generate`. For `ai_extract`, use `source` instead of `attachments` and
declare the output schema.

```json
{
  "kind": "ai_generate",
  "prompt": "List the items with their original page numbers.",
  "attachments": { "kind": "formula", "expr": "vars.plan" },
  "pdfRange": { "kind": "formula", "expr": "item" },
  "sourceReport": true,
  "resultVar": "batch"
}
```

Check `batch.sourceReport.partial` and `batch.sourceReport.documents[0]` before
saving `batch.value` in a separate write step. A complete receipt covers the
**requested range**. Verify the fingerprint and contiguous `pageNumbers` from
1 through `totalPages` across the plan. `nextPage` is the first page still to
supply, or null at the end. On a partial read, inspect `reasons` and retry
from that page in a smaller group or with a vision model. A replacement PDF
requires a new plan. In preview, a mismatched or repeated range increments
`unplannedRanges` and cannot verify another batch.

For long jobs, use a recoverable background action with a lock key. Save
completed ranges by file fingerprint, page and extraction settings. Process
only the remaining ranges after interruption. Keep unreadable pages visible
and verify the extracted records before accepting changes.

### Editing an existing app with React and TypeScript

Keep the existing screens, roles, actions and data. For an interactive control on a signed-in
page, use `app_code_component` with its TSX source and place it with `app_add_components` in
an existing section. Studio manages the TypeScript checks and Vite build. `app_code_types`
lists the approved libraries.

After `app_code_component` reports a successful build, pass the section ID as
`parentId` and the placements as an array. This example adds the existing
`TeamCounter` component without replacing other controls in the section.

```json
{
  "appId": "APP",
  "parentId": "SECTION",
  "components": [{ "type": "code_component", "props": { "component": "TeamCounter" } }]
}
```

Check which screens are public before choosing the section. Keep internal
controls on a signed-in screen. If the app only has a public form and you
need a staff view, add a separate screen with `app_add_screen` and use its
`sectionId` as `parentId`. Leave the public form and its permissions intact.

Read a project file with `app_code_read` before editing. Pass the returned `version` (also
called `fileVersion`) to `app_code_edit` or `app_code_write`. The separate `definitionVersion`
belongs to the app. A screen edit can advance it while the file stays unchanged. If a
file changed, read it again before reapplying your edits.

### App tests

MCP clients discover the saved-test tools in the App Studio tool list:
`app_list_tests`, `app_get_test`, `app_upsert_test`, `app_run_tests` and
`app_delete_test`. Every call needs `appId`. Use the list and read tools before
editing, and set `verify: true` on an upsert when you want to check the saved
revision right away. For example, `expectRevision: 0` on an upsert means
create-only. The practical workflow, filters, partial-run behavior and test
examples are in [Tests of an app](./apps-tests.md#use-the-tests-through-mcp).

Deleting a test is a destructive write. `app_delete_test` removes exactly one
test by its `testId`, with optional `expectRevision` to guard against a change
since it was read. It has no bulk operation and read-level tokens cannot call
it. The in-product AI builder does not have this tool.

The app owner can use `app_list_test_runs` with `appId` and an optional `testId`
to find earlier rounds. Call `app_get_test_run` with `appId` and `roundId` to see
a round, or add `testId` for one outcome. With `testId` alone you get its
latest run. Pass `nextOffset` as `offset` with the same round ID for more results.
A logged action also has a `runId` for `app_get_run`. Test history includes
status, duration, available steps and failed checks. It keeps counters, boolean
values and known outcome statuses. It masks free text, other numbers and complex
values. Use the test ID with `app_get_test` for the current name and target.
An offset past the last available result returns an empty page with the current
total. Up to 50 non-empty rounds per app are kept within
`STUDIO_APP_RUN_RETENTION_DAYS`. A deleted test loses its detailed results.
A round's original summary can still include that test. If `historyAvailable`
is false, keep the immediate response.

## Access control

Four independent gates, all of which must pass:

1. The platform administrator has enabled this server under **MCP access**.
2. A valid bearer token (`bfmcp_…`, or a legacy `bfmcp.…`) — resolves to exactly one
   active Bee Flow user, carries the `studio` server in its scope, and comes from
   an address its own IP list and the organisation policy allow. Read-level tokens
   only ever see and call read-only tools.
3. The user's `app_studio` licence capability and `manage_apps` permission.
   Bee Flow checks both on every call.
4. Write access to the target app — the same owner check the REST API uses.

A token grants exactly what that user could do in the App Studio UI: no more, and
never another user's apps.

### Organisation policy

Org admins can switch MCP off for the organisation, allow it only from given IP
ranges, limit it to certain roles or users, and refuse legacy tokens, under
**Organisation → Security → MCP access**. The strictest rule wins, and a refusal
never says which rule failed. Details are in
[Building automations from your editor](./automations-mcp.md#organisation-policy).

## When to still use a template

Templates remain the right answer for an app that ships with the product and
every tenant should be able to install. Use MCP for building and iterating; move
something into `server/appStudio/templates/` when it has earned a place in the
catalog. See [App templates](apps.md).
