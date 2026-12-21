---
title: Tests of an app
---

# Tests of an app

A saved test checks an outcome you care about. It can cover an action, a screen, a component,
a calculation or a permission. Run it again after a change to find out what still works.
Action tests run in a **test copy** with their own **test data**. They leave live records alone.
A step that would contact an outside service uses the example reply you give it.

In an empty test list, choose **Suggest tests** to prepare a request for the assistant.
Edit the request before sending. It asks for a typical task and a case where something goes
wrong. You can also choose **New test** as soon as the app has something to check. A team
reports when saved tests did not run, even if its other checks passed.

You find the tests in the **Tests** view of the editor (the segment after Roles). A dot next to the
save status shows how they stand: red when a test fails, green when every test passes, hollow when
some have not run since they were saved. Click the dot to open the view.

## What a test does with each step

Every step kind has a fixed answer to "what happens in a test":

| Answer | Step kinds | In a test |
|--------|------------|-----------|
| run | variables, conditions, switches, loops, code, calling another action; creating, changing and deleting rows | Runs as usual. A step that writes rows writes them in the test copy (see below), never in the app. |
| mock | AI steps, knowledge base questions, data reads from a connector, a web request (also a `GET`), browsing, the query log of a knowledge base, a sanctions check | Answers with the mock you give in the test. Without one the test ends in `error` with the code `needs_mock` and a hint which step needs an answer. A step that waits for an approval goes on as approved unless the mock gives another decision. |
| capture | files and documents, mail, automations, asking for an approval | Not done. The test records what the step would have done: files under `wouldWrite`, mail under `sent`, the rest (automations, approvals) under `effects`. |
| skip | steps that need the page (navigate, dialogs, a toast, a download) | Skipped. |

On top of that, a test runs in a closed world: any other attempt to reach a host outside Bee Flow is
refused, and the test ends in `error` with the code `outbound_attempted` and the host it tried.

## The test copy

Every app gets a test copy the first time its tests run: a second app that nobody owns, in the same
organisation, never published, with a schema of its own built from the app's data model. It shows up
in no list, search or count of apps; its storage counts in the organisation's storage.

- The copy holds the app's **test data**, not its rows. A step that creates, changes or deletes rows
  does that in the copy; afterwards `rows.<table>` reads the copy (`rows.orders.count`,
  `rows.orders.o1.status` for the row of the test data named `o1`).
- After every test that wrote rows (or brought rows of its own, below) every table of the copy goes
  back to its starting rows in one go, also the rows a delete took along and the values the database
  computes. The next test starts from the same rows, whatever the order the tests run in.
- A record trigger of your draft counts in the copy but never runs: `fired.count` is how often the
  draft's triggers would start, `fired.items` which ones on which row. Nothing is delivered.
- A test acts as nobody of your organisation: as the owner of the copy (who may do everything), or
  as one of the **personas** of the test data. It never uses your mailbox, connections or AI budget,
  so whoever may edit the app can run its tests, also a builder who is not the owner.
- The copy has no connections: a table filled by a connector or a source is an ordinary table there.
- When the data model changes, the copy follows it with the next run. A copy nobody tested with for
  `STUDIO_APP_TWIN_IDLE_DAYS` days goes, and comes back with the next run.

On a server that keeps app data in SQLite (not Postgres) there is no test copy: the tests run on the
app itself, record what they would write under `wouldWrite`, and only the owner runs them.

## Test data and personas

Open **Tests**, then the **Test data** tab.

- Per table, the rows the tests start from, in a grid. **Suggest edge rows** fills in rows that break
  apps, from the field types alone: empty values, zero, a negative number, a long text, letters with
  diacritics, every choice, month end, a leap day, the days the clocks change. They are kept only
  when you click **Save**. Give a row a name to point at it from a test.
- A date may be relative: `@today`, `@today+3d`, `@today-2w`, `@monthEnd`, `@now-2h`. It is worked
  out on the day of the database each time the copy is filled, so a test still holds a month later.
  An expectation may use the same words.
- **Personas** are who a test acts as. A persona has a role of the app, or the groups of your
  organisation it is in (then the app's role mapping gives it its role, the way it gives a person
  theirs), and the attributes a row rule reads, such as `region = North`. A row of the test data can
  be a persona's own (`$by: "persona:north"`), for rules about own rows.
- Test data is synthetic. The AI writes it from the data model only and never reads a row of the
  app. If you type a real value, erasing a person by that value (the warehouse erase with
  `{ subject }`) also takes it out of the test data, the tests and their kept revisions, the kept
  reports of the check before publication and the logged runs of the tests (it becomes `[erased]`),
  and drops the test copy. Typed rows have no source key, so an erase by key finds nothing there.
- An app has at most `STUDIO_APP_TEST_FIXTURE_ROWS` rows of test data, and one table at most
  `STUDIO_APP_TEST_FIXTURE_PART_BYTES` of it; a save or an import above either is refused.

In a test, `as: "persona:north"` makes it act as that persona (a persona whose role may not run the
action gets a run that stops at once), and `given` adds rows for this test only:
`{ "orders": [ { "$key": "o9", "status": "open" } ] }`. In `scope`, `{ "$ref": "orders.o1" }` is the
row named `o1`.

## Kinds of tests

| Kind | What it tests |
|------|---------------|
| Action | One action, from the input you give it (above). |
| Trigger | One record trigger: the test makes a change in the copy (`write: { table, event: create, values }`, or `update` / `delete` of a named row) and `fired` says how often this trigger would start; `firedAll` counts every trigger. |
| Public page | One action as a visitor of the app's public page runs it. The action must be on a public screen, and a step a public page refuses makes the test stale. Or the page itself: a public screen opened as the visitor, with steps, as a [screen test](#screen-tests) (in the copy only). |
| Screen | One screen opened as a person with a role, in the test copy: it follows the steps you give (click, type, wait) and reads what the page shows. See [Screen tests](#screen-tests). |
| Access | What each role reaches: for every persona with a role, the rows it reads per table against what the app's access rules say (none, own rows, a row rule, every row), and that it cannot change a row another persona made where its role changes only its own rows. Add probes of your own: a persona, a table and how many rows it should read. |
| Code component | One code component, drawn on its own with the values the test gives it. It reads nothing of the app, so it runs outside the test copy: a round of only these tests opens no copy, and anyone who may edit the app runs it on any server. |
| Load | What the load of one source makes of rows you give it as test data (no source is contacted): how many rows are written, which are turned away (`rejected`), and the rows the raw table holds afterwards. Needs the data warehouse; only the owner of the app writes, reads and runs it. |
| Recipe | What the recipe of one model table makes of rows you give the tables under it (raw tables and app tables; a recipe that reads another model table gets the whole chain built from them): the rows, how many, and sums per group. A join on keys that repeat fails the test with the sentence of the join. Needs the data warehouse; only the owner of the app. A recipe that cannot run ends the test as not run to the end, never as passed. |
| Measure | What a measure answers on the test data (plus rows of the test itself), with a split, a period or a filter, against the numbers you worked out by hand, as a persona: a measure that persona may not see stays out of the answer, and `hidden` says it must. Works without the warehouse. |

The rows of a data test (given and expected) are test data: write synthetic values. They are kept in
the test, so erasing a person by value takes them out too. A test holds at most
`STUDIO_APP_DATA_TEST_ROWS` given and `STUDIO_APP_DATA_TEST_EXPECT_ROWS` expected rows (`0` = no
limit). They run in the test copy only; the failure of a column that names a person shows `[hidden]`
instead of its value. In the Tests view a data test is a form of grids: type the rows, leave a box
empty to leave it out of the comparison, and say whether the order counts.

**Checks and changed recipes.** The checks of a model table (`checks`) are not tests: the Tests view and the
check before publication show them as a line of their own (how the last refresh of that table ended, in counts),
and they never change a result or the outcome of the check. A recipe that is changed since its table was last
built is compared with the live table before the new rows take its place: the number of rows and, per group of
one column, the number of rows and the sums, as counts only (never a group name or a value). Under the policy
`block` or `warn` of the app a difference above `STUDIO_APP_RECONCILE_TOLERANCE_PCT` (default 0: any) holds the
new rows exactly like a failing `block` check: the live table stays, and the owner lets the new rows through or
turns them down; under `off` the run says what differed. The check before publication also says, as a line that
asks nothing, when a changed recipe or measure reads a table above `STUDIO_APP_GOLIVE_SCAN_ROWS` rows or has no test.

Above the tests, the view names triggers that start on the same change of a table, and a trigger
whose action writes the table it listens to (each run would start the next).

## Screen tests

A screen test opens one screen of the app in the headless browser, as a **person of your test data**, in
the test copy. The page is the real app runtime: it draws what that person's role may see, and what a
click starts runs on the server against the test copy, as that person. Nothing of your real data is read,
a mail is recorded and never sent, and a call to the outside is answered by the test's mock.

| Part of the test | What it does |
|------------------|--------------|
| Screen | The screen to open. A screen the person's role may not open is a **result**, not an error: say `screen.shown` is false and the test passes. |
| Looks at it as | A persona of the test data. Left empty: the first persona that has a role. A persona by group sees the screen of the role the role mapping gives it. |
| Window size | Desktop, tablet or phone. One per test; the default is desktop. |
| Steps | Click a part of the screen, type a value into one, wait for a part or for a text. You pick the part from the list of the screen; an id is never typed. |
| Checks | What the page shows (the text, whether a part is there, its text, how many there are), the rows the clicks left in the copy, what was sent or recorded, and `screen.shown`. |
| Buttons against access | The buttons this person sees, against what its role may do in the live version: a role that loses a button fails, and so does a button shown for an action the role may not run. |
| Look | The page written down as text and compared with a look a person approved (below). |

The page makes **no network request of its own**. Its data is read from the test copy as that person's
role may read it, and an action goes to the server through one in-process function. A request that leaves
the page anyway is refused, and the test fails with the request named. A page that never reports that it
is drawn (a part still shows a loading state) is not a pass: the test says what was missing and ends
`infra`. A server without a screen renderer says so (`no_renderer`).

When an action a click starts stops, the result says which step of the steps it was, which part of the
screen was clicked and which step of the action stopped.

### Test a file collection

For a [local file collection](./apps-local-files.md), add **Choose test files** to a screen journey.
Choose a local file picker set to **Collect only** and enter up to 25 comma-separated names ending in
`.txt`, `.csv`, `.json` or `.pdf`. Set the picker to accept these types. The test generates sample contents
in memory. Paths, URLs and real files are excluded.

Add **Check ZIP download** for a file queue on the same workspace with **Original files** enabled.
The isolated browser confirms this local operation, checks the suggested file name and successful
download, and discards the ZIP. Add an expectation for the file names in the queue. This is the
corresponding journey for a screen test in `app_upsert_test`.

```json
[
  { "pickFiles": "cmp_pick", "files": ["one.txt", "two.csv"] },
  { "download": "cmp_list", "name": "documents.zip" }
]
```

These steps are available on native screens. Test PDF rendering, OCR and the content of redacted
copies in the web app. The isolated screen renderer does not run the PDF or OCR workers.

### The look of a screen

With **Compare the page with a look a person approved** the page is written down as text (every element,
its classes and its words, with the clocks and generated numbers masked) and compared with the look a
person approved. The first run has nothing to compare with: it ends `Error` and the look it drew waits in
the test's panel. A person approves it there (**Approve the new look**); from then on the test fails when
the screen looks different, and the panel shows what changed line by line.

- **Only a person approves a look.** The assistant can propose one (`app_propose_baseline`: the test runs
  once and its drawing waits; one card asks the person), never approve it, and never loosen a test to make
  it pass.
- A difference that only comes from the platform (a new version of Bee Flow or its house style) while your
  app and test data are exactly what the look was approved on **never fails a test**: it is a line of its
  own in the result, and the person approves the new look when they have seen it.
- The texts are kept per test, capped by `STUDIO_APP_TEST_SNAPSHOT_BYTES`, travel with an export, a template
  or a Solution only as the look that was approved (never its history), and arrive as a proposal. When a
  person is erased by their value, every look that holds it is removed and approved again.

### Duration

Screens are drawn one browser context each, and at most `STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY` (2) at a
time per server process: the screen tests of every round running on it and the builder's screenshots
share those slots. The tests of one round run one after the other; the slots keep several rounds and
screenshots at once from filling the browser. A draw above the limit waits in the queue, in the order
it came, and never fails for it.

Measured on a development stack (one shared browser, a machine under other load): **forty screen tests
of one plain screen**, each opening it as a persona, taking one click and reading the page, ran as one
round in **36 seconds**, about 0.9 s per test. A screen with many components or slow data takes
longer. A round that reaches `STUDIO_APP_GOLIVE_FAST_BUDGET_MS` ends its remaining tests `infra` and
says so.

## Write a test

1. Open **Tests** and click **New test**.
2. Pick the action, give the test a name, and edit the test itself (JSON):
   - `scope`: what the run starts with (form fields, variables, the row), as when you run the action
     by hand;
   - `mock`: per step path, the answer of a step that would reach outside Bee Flow, for example
     `{ "steps[0]": { "text": "Approved" } }`;
   - `expect`: a list of `{ path, op, value }`. A path starts at `ok`, `stopped`, `vars`, `result`,
     `sent`, `wouldWrite`, `effects`, `rows` or `fired`, or at a step (`steps[0].result`). A new test
     starts with one expectation: the run ends well (`ok is true`).
3. Click **Save**.

Click **Run** to run the test (it saves an edit first), or **Run all** above the list. The panel
shows the last run and what went wrong; **Open the run** shows every step of that run.

## Say what a test protects

A test only counts as coverage once a person says in one sentence what it protects and confirms it
(**What it protects**, then **Confirm**). Until then the list calls it "Not confirmed". A test the
AI wrote from the current behaviour is "Current behaviour, not confirmed": it shows what the app does
today, not that this is right. A test that only checks that the run ends well is a smoke test and
says so.

The view shows how many actions have a confirmed test.

## Outcomes

| Outcome | Meaning |
|---------|---------|
| Passed | Every expectation held. |
| Failed | An expectation did not hold; the panel lists which, with what came out. |
| Error | The test could not run: a step needs a mock, the test no longer fits the app (a removed action or step), or the run tried to reach outside Bee Flow. The hint says what to do. |
| Not run to the end | The run hit a limit (the time budget of a round, a rate or read limit). It runs once more and is labelled; it never counts as passed. |
| Not run | Not run since it was saved. |

## Use the tests through MCP

MCP clients can discover `app_list_tests`, `app_get_test`, `app_upsert_test`,
`app_run_tests` and `app_delete_test` from the App Studio tool list. Every call
includes the target `appId`. Start with a compact list when you only need test
ids, status and revisions:

```json
{
  "appId": "<app-id>",
  "kind": "action",
  "status": "issues",
  "compact": true,
  "offset": 0
}
```

`kind` and `status` filter the list. Status can be `passed`, `failed`, `error`,
`infra`, `not_run` or `issues`; `issues` means the last result failed, errored
or hit an infrastructure problem, even if a later edit made it stale. Compact
results include at most 50 matching tests and a `nextOffset` when another page
is available. Pass that number as `offset` with `compact: true`. A stale test
shows `status: "not_run"` and its `previousStatus`.

Read a test's full saved specification before editing it:

```json
{ "appId": "<app-id>", "testId": "<test-id>" }
```

Save a new test with `app_upsert_test` and `expectRevision: 0`; this means
create only, so the call cannot overwrite a test created in the meantime. To
edit an existing test, read its current revision and pass that revision as
`expectRevision`. Existing checks and inputs are retained; changing an
expectation requires a person's review in the editor. Set `verify: true` to
run the saved revision immediately, then inspect `verification.status`—the
test can be saved even if verification cannot finish.

```json
{
  "appId": "<app-id>",
  "kind": "action",
  "target": { "actionId": "<action-id>" },
  "name": "Rejects an empty request",
  "expectRevision": 0,
  "verify": true,
  "spec": {
    "scope": { "form": { "request": "" } },
    "expect": [{ "path": "ok", "op": "is", "value": true }]
  }
}
```

Run the whole suite, retry issues, or select a smaller set with `app_run_tests`.
For example, `status: "not_run"` selects tests without a result for the current
saved version:

```json
{ "appId": "<app-id>", "status": "not_run", "compact": true }
```

The default `fast` tier checks tests impacted by changes, new tests, changed
tests and previously unsuccessful tests; `full` checks every test. Filters
intersect, and a filter replaces the default impact selection. `only` accepts
test ids (preferred) or names; `names`, `actionIds`, `kind` and `status` can
also narrow a run. A passing subset is only a partial result. It does not
replace the full exact-version round required by the check before publication.
Only a full passing report for the current app version and test inputs can
stand in for that publication check.

`app_delete_test` permanently removes one test and its revisions, approved
looks and saved test results. It is a destructive write: use the exact
`testId` from the list and, after reading the test, pass its current revision
as the optional `expectRevision`. It has no bulk mode; read-level tokens cannot
call it. The in-product AI builder does not get this tool and cannot remove
tests.

```json
{ "appId": "<app-id>", "testId": "<test-id>", "expectRevision": 3 }
```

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

In the editor, **Test run history** shows the result at the time of each
run. It marks simulated steps and gives the test and app version. **Earlier
versions of this test** shows the saved checks and purpose instead. Preview a
version and choose **Save as a new version** to use it again. The current
test stays in place until you save. A version without a purpose clears the
current purpose and its confirmation. Review the restored checks and run
them against the current draft.

## Tests and the AI builder

The AI builder reads, writes and runs tests too. It may add expectations to a saved test, but never
drop or change one: a change to what a test expects comes as a proposal in the chat, and only a
person who accepts it changes the test. It cannot remove a test; you do that in the panel's menu.
**Bewerken** in the panel puts a request about the test in the chat, for you to finish and send.

At the end of a turn the builder keeps a short test report: the outcome of the last round the AI
ran, whether the app changed after it, or that the app changed and no test ran. The AI reads it at
the start of its next turn.

## The check before publication

Publishing an app, and saving the data model of an app that is published, first goes through a
check. It compares the draft with the version that was last published and asks about what would
surprise the people who use the live app:

- **Who reaches what.** Per role and for the public page: the screens it reaches, the actions it can
  run (also through other actions), per table and verb how many rows it reaches (none, its own, all),
  hidden and read-only fields, the role mapping, the public surface, the triggers that are switched
  on, and what each action can change or send. A wider reach asks for an acknowledgement; a lost one
  (Sales can no longer approve) is its own line with its own acknowledgement; a narrower one is only
  shown.
- **Names that disappear.** A table, field, role, screen, action, public address or webhook address
  that existed at the last publication goes only with a reason. The reason is kept.
- **The live version.** A data model save that removes a field the live version still reads is
  refused under `block`, and asks one acknowledgement under `warn`. The answer names the field and
  offers a route: retire the field first, publish, then remove it.
- **Field types in formulas.** A formula that uses a text field as a number is an error when you
  publish, and a warning when you save.
- **The tests.** The fast round runs the tests the change touches while you build. Publishing
  without a report for this exact version runs the full round: every test of the app, also those of
  parts that did not change, which the report lists as run. A test that existed at the last
  publication and is gone asks an acknowledgement. One check runs per app at a time.

The outcome is one sentence at the top of the **Check** tab of the publish dialog, with "What
changes" in detail in the panel on the right. A round that could not run to the end (`infra`, or a
test not run) neither blocks nor passes. When nothing else is missing, the publication waits for the
round and goes on by itself when it is green, with the acknowledgements given at the time; a later
publication of the same app replaces the waiting one. A publication that still misses an
acknowledgement or a reason starts no round: answer the lines and publish again. **Run every test**
on the Check tab starts the full round by hand, and also lets a waiting publication go on. The
waiting publication is kept in the database, so every server process can follow it and the one
whose round ends publishes it. When the round stopped with its server (a restart), the editor says
so within about two minutes and you publish again. Such a publication never goes on later by
itself: a round started afterwards ends it first, and one nobody follows ends after a day. How it
ended stays readable for 30 minutes. The same app, data model and tests (the fingerprint) reuse the report of the last check,
also after an update of Bee Flow. Reports are kept for `STUDIO_APP_GOLIVE_REPORT_DAYS`. The
acknowledgements go in the publication audit as codes and counts, never as values of rows.

### Policy

| Policy | What a finding does |
|--------|---------------------|
| `off` | No test round. A wider reach still asks one acknowledgement. |
| `warn` | Every finding asks one acknowledgement of the owner. |
| `block` | Publish stays off until a second person (another builder of the app) acknowledges the lines, through an approval. The owner alone cannot pass it. |

Under `block` the **Ask a second person** button asks the other builders of the app about exactly the
lines of this round (or, in the data model editor, of this save); an approval of an older round does
not pass a newer one. There is nothing to ask while a line still needs a fix or the round is still
running.

### Data model saves

A save of the data model of a published app goes through the same check. The dialog in the data
model editor lists each line with what it needs: a box to acknowledge, or a field for the reason a
published table, field or role is gone. Save sends them along. The acknowledgements and reasons are
recorded only once the save is committed.

When the AI builder makes such a save, the change is not saved: it comes as a card in the chat
("Confirm change to the live app"). **Apply this change** saves it with your acknowledgement. A
line that needs a reason or a second person cannot be answered on the card: open the data model in
the app editor and save the change there. A save through the Studio tools for external assistants
gets the same answer.

The default is `off` for an app only its owner opens, `warn` once others open it, and `block` on a
Solution stage. A Solution stage app gets its changes through a Solution upgrade, which does not
run this check, and a data model save on such an app skips it as well. An organisation admin sets a minimum in the organisation settings; an app can only
be stricter. A person changes the policy of an app in the publish dialog; the AI builder has no tool
for it, and a lowering is recorded in the audit.

An app that existed before the check was introduced gets one free pass: its first check records the
baseline (who reaches what, and the fingerprint) without asking anything. From its second
publication the policy holds in full against that baseline. A new app has no such pass.

The check adds little to a publication under `off`: on an app of 43 screens and 42 actions the
comparison takes about 4 ms (median, 6 ms at the 95th percentile, measured over 300 runs of the
check with the stores in memory), next to a few reads of the app's state. No test round runs under
`off`.

### Restore points and row counts

A data model save on Postgres keeps what it removes. A removed field's values (only the rows that
had one) and a removed table's rows go into a restore point first, in the same transaction as the
removal. The table panel lists the removed fields a restore point still holds; **Restore removed
field** puts the field back with its values, under its old key, as long as no other field has
taken that key. A removed table can be brought back whole as well
(`POST /api/studio-apps/:id/data/tables/:tableId/restore`). A restore point is kept for
`STUDIO_APP_RESTORE_POINT_DAYS` (30) days and counts in the app's storage quota. A record that is
deleted, and a table that is emptied, leave the restore points of their table too, and erasing a
person's data removes their rows from them. A raw table that was removed from the data model is no
longer in the warehouse panel, so a person is erased from what it left behind with
`POST /api/studio-apps/:id/data/tables/:tableId/removed/erase` (`{ keys }` or `{ subject }`, as the
warehouse erase): their rows leave every copy and their keys are suppressed, so neither a restore
nor a later load brings them back. On SQLite no restore point is kept: the dry run then says that
removed values are removed for good.

Every save also counts the rows of each table it changes, and a checksum of their ids, before and
after the migration. When rows are gone that no planned removal explains, the whole save is rolled
back and refused with `migration_row_loss`, naming the tables and how many rows went missing.

Before the save, the dry run counts what the change would break in the rows that are there: empty
values of a field that becomes required, duplicates of a field that becomes unique, values outside
a new minimum, maximum, length or option list, and values of a field that is removed. Only the
counts are shown, never the values.

### Change a field the live version reads

Under `block` a save that changes the type of a field the live version reads, or makes it required
or unique, or gives a stored rule a new formula, is refused, and the dialog offers **Change it
safely**. The same panel (**Change a field safely** in the table panel, or the AI builder's
`app_propose_field_change`) first shows the steps with their counts: how many rows, how many have a
value, how many will not fit the new type, and how many places in the app read the field. Nothing
is written until you start it.

1. A new field with the new type is added next to the old one, with a rule that fills it from the
   old one on every write. The live version keeps writing the old field.
2. A job fills the new field for the rows the table holds.
3. Once the newest fill job of the route is done and no write is waiting for its rules (otherwise
   `change_not_filled`), **Switch the draft** makes the draft read and write the new field
   everywhere it used the old one. From then on the rule only runs for a write that names the old
   field (a write of the live version): a run over the whole table, or a write of the new version,
   leaves the new field as it is.
4. You publish the draft.
5. After the watch of that version is green, **Finish** removes the rule and the old field (its
   values go into a restore point) and gives the new field its rules (required, unique). With
   `STUDIO_APP_WATCH_HOURS=0` there is no watch, and Finish only waits for the publication.

The route does not start while a job or a sync runs on the same table (`table_busy`), and there is
one route per field at a time. **Stop** takes the new field and its rule out again before the
switch. The saves of the route itself (start, switch, stop and finish) pass the check of a data
model save under `block` and `warn`. Over MCP `app_propose_field_change` only shows the steps: a
person starts the route in the table panel of the app editor (`needs_person`). Under `warn` and
`off` the panel also offers the change in place; it then says "Live as soon as you save, cannot be
undone". Under `off` a change in place of a saved field (type, required, unique, a stored rule)
says the same in the table panel, without a dialog.

When the draft adds a read that no index covers (a filter or sort field of a list, a filter of a
record step, or the link a filter goes through, such as `customer.segment`: then the join key
`customer` is named too) on a table of more than `STUDIO_APP_GOLIVE_SCAN_ROWS` (100,000) rows, the
check before publication says so as advice. It does not block the publication.

## Make an older version live again

The version history (**Version history** in the editor header) lists publications and checkpoints in two
lanes. The checkpoints of the editor and the AI builder keep the newest 20; publications are kept
apart (`STUDIO_APP_PUBLISHED_VERSIONS`, 100), so a busy afternoon of AI turns never removes a
published version. Each publication shows whether it is live, the verdict of its check, and when
that check ran: "Checked on (date), different model" when the data model has changed since.

**Make this the live version** on a publication moves the live app back to it in one step: the
triggers and webhooks of that version are armed again, the move is recorded in the audit, and your
draft stays as it is. Before the move the dialog says what a rollback does not bring back:

- rows that the newer version wrote stay in the tables;
- mail that was sent stays sent;
- writes to outside services stay done;
- fields added to the data model stay (the older version does not use them);
- the outcomes of recipes stay as they are until the next refresh.

A version that reads a field the data model no longer has is refused with a sentence that names the
field: add it back to the data model first, or choose a newer version. A publication from before
version numbers were kept on publications (other than the newest one) has no version number and is
refused too: restore it as the draft and publish that instead. After the move the smoke
tests run on the version that is live again; their report is kept next to the older report of that
version.

## The watch after a go-live

For `STUDIO_APP_WATCH_HOURS` (24) after a publication or a rollback, Bee Flow compares each action
of the new live version with the version that was live before, per origin (where the run started): the error rate, error codes it did not have before, the 95th percentile of the
duration, and how often each trigger runs per hour. A comparison needs `STUDIO_APP_WATCH_MIN_RUNS`
(20) runs on both sides; a new error code counts from its first run, so an action that runs once a
month is still reported. When something clearly got worse (twice the error rate, twice as slow, a
trigger that runs twice as often, or a new error code), the owner gets one notice in the app and one
mail. Both name the app and the actions, nothing else; the runs of the app show the details, and
the version history can make the previous version live again. A window that ends without a finding
closes green. The first publication of an app has nothing to compare with and is not watched.

## Tests travel with the app

An export, an import, a template and a Solution carry the tests and their revisions, the test
data with its personas, and the looks a person approved for the screen tests (they arrive as proposals). Imported tests arrive unconfirmed: confirm them again in the Tests view. A
test that does not fit the app it arrives in (its action is missing) reports an error with a hint
when it runs; test data that does not fit its data model is left out, and the import says so.

## Limits

| Variable | Default | Purpose |
|----------|---------|---------|
| `STUDIO_APP_TESTS_MAX` | `500` | Tests one app may have. |
| `STUDIO_MCP_RUN_TESTS_MAX` | `100` | Tests one round runs. |
| `STUDIO_APP_GOLIVE_FAST_BUDGET_MS` | `60000` | Time budget of one round, in milliseconds. `STUDIO_MCP_RUN_TESTS_BUDGET_MS` is the older name and still works when the new one is not set. |
| `STUDIO_APP_TEST_REVISIONS` | `50` | Revisions kept per test. |
| `STUDIO_APP_TEST_FIXTURE_ROWS` | `20000` | Rows of test data one app may have. |
| `STUDIO_APP_DATA_TEST_ROWS` | `2000` | Rows a data test is given. `0` = unlimited. |
| `STUDIO_APP_DATA_TEST_EXPECT_ROWS` | `2000` | Rows a data test expects. `0` = unlimited. |
| `STUDIO_APP_RECONCILE_GROUPS` | `100000` | Groups read per table when a changed recipe is compared with the live table. `0` = every group. |
| `STUDIO_APP_RECONCILE_TOLERANCE_PCT` | `0` | The percentage of groups that may differ before a changed recipe holds the new rows (0: any difference). |
| `STUDIO_APP_TEST_FIXTURE_PART_BYTES` | `33554432` | Bytes of test data of one table (32 MiB). |
| `STUDIO_APP_TWIN_IDLE_DAYS` | `30` | Days a test copy is kept without a test run (`0`: kept with the app). |
| `STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY` | `2` | Screens one server process draws at once, for the screen tests and the builder's screenshots together. Above it a draw waits in the queue (`0`: unlimited). |
| `STUDIO_APP_TEST_SNAPSHOT_BYTES` | `262144` | Bytes of the text of one approved look of a screen (256 KiB). A larger screen cannot be compared and the test says so (`0`: unlimited). |
| `STUDIO_APP_GOLIVE_WORKERS` | `1` | Checks before publication one server process runs at once, in a lane of their own. |
| `STUDIO_APP_GOLIVE_BUDGET_MS` | `900000` | Time budget of the full round of the check before publication. The round runs as a job of the data queue in its own go-live lane. |
| `STUDIO_APP_GOLIVE_REPORT_DAYS` | `365` | Days a report of the check is kept (`0`: always). |
| `STUDIO_APP_PUBLISHED_VERSIONS` | `100` | Publications kept in the version history. |
| `STUDIO_APP_WATCH_HOURS` | `24` | Hours an app is watched after a new version goes live (`0`: no watch; a fraction such as `0.1`, six minutes, for a test stack). |
| `STUDIO_APP_WATCH_MIN_RUNS` | `20` | Runs per action before the watch compares rates and durations (`0`: no minimum). |

`0` means unlimited for each of them, unless the line says otherwise. See [Environment variables](../self-hosting/env.md).
