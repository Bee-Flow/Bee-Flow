---
title: Loading data at scale
---

# Loading data at scale

An app table is made for the rows people add and change one at a time. For a large list that
comes from somewhere else (an export of millions of rows, a web service you read page by page) an
app has **raw tables**: tables that a **source** fills in the background, a page of rows at a
time, and that keep every load visible.

Loading data at scale is off on a new server. The administrator of the server turns it on with
`STUDIO_WH_ENABLED=1` (see [Environment variables](../self-hosting/env.md)); it needs the app's
data on Postgres (`STUDIO_APP_ENGINE=pg`, the default).

## From a source to a dashboard

For a sales report, start with two exports, one row per order and one row per customer.

1. In **Data → Sources** add the exports separately. Use the order number as the key for
   orders and the customer number as the key for customers. Confirm each source and load it.
2. In **Transform**, start a model table from the orders. Open a column menu to sort the
   preview or filter by condition. A list of values, where available, comes from the preview.
   A filter you publish applies to all rows.
3. Choose **Merge**, select customers and match on the customer number. Check how many
   orders match. Keep unmatched orders if the total must include customers with missing details.
   A duplicate customer number can multiply sales, so check the key before grouping.
4. Keep the region from the customer table. Group by region and sum the order amount.
   Select any step to see its result. A new step goes after the selected step. You can undo
   and redo edits in this session. Publish the steps and check the refresh in **Activity**.
5. Under **Tables**, open the model table's details and choose **Create dashboard**.
   Select the total and the region, review the chart and choose **Add to app**. The components
   read the model table under the viewer's access. Search in the grid filters that grid only.

In **Tables**, show **Sources and loaded data** to trace the path from a source to a model.
A relationship between two tables lets a screen use linked records. A merge combines columns
in the result of a transformation. Editing the steps leaves the raw input intact.

### Check the next refresh

Open a model in **Transform** and select **Quality checks**. Publish or discard draft steps
first. You can test for missing values, unique keys, a row count range, allowed values,
a matching value in another table or a custom condition. Test a rule against the current
data before saving. Saving a rule changes the checks on future refreshes.

With a warning, the app can use the refreshed rows. A blocking failure keeps the last accepted
rows available. Open **Activity** to review the held refresh before accepting or rejecting it.
If someone else changed the model during your edit, review the latest version before saving.

## Raw tables

A raw table holds what a source delivers, row by row, under the key the source gives each row.
Loading the same rows again changes nothing; a changed row is written once more and counts as
changed. Next to your own fields a raw table keeps a few of its own (their names start with
`_bf_`): the row's key, a fingerprint of its values, the run that last wrote it, and (for a
file source) the row of the file it came from.

- Only the owner of the app reads and changes a raw table. Someone who uses the app gets no
  access to it, and a screen or a form never writes into it: only a load does.
- A raw table counts towards the size limits of the app and of the organisation
  (`STUDIO_WH_MAX_ROWS_PER_TABLE`, `STUDIO_WH_MAX_DB_BYTES`, `STUDIO_WH_MAX_DB_BYTES_PER_ORG`).
  A load that reaches a limit stops with a sentence that names it; the rows it wrote before
  stay.

## The Sources tab

Open **Data → Sources**. You can also use **Add data** under **Tables**. Choose a source
when you want Bee Flow to keep a loaded table. Choose an app connector to call a mailbox,
an integration, an automation or a web address from the app. A blank app table is suitable
for rows people enter through a form.

Per source you see its table, how it loads (everything, only what changed, or only new rows), its
schedule and its state, and what you can do now:

- **Load now** queues a load at once.
- **Pause** stops a source from loading, by hand and by schedule, and cancels a load that has not
  started.
- **Resume** lets a paused source load again, on its schedule too. It keeps your confirmation, so
  a source that still waits for one keeps waiting. Pausing and resuming are in the audit list.
- **Confirm** is there when a source waits for you (see below).

Under the sources is the list of loads of the selected source: every load, one that failed too,
with its status, the rows it read, wrote new, changed and refused, how long it took and what
happened. What happened is a sentence that says what went wrong and what to do (the source refused
access, the address does not exist, the source is busy and the load tries again by itself, ...);
the code and what the source answered are under **Details**. A load that has to wait (because the
app or the organisation already runs as many loads as it may, or the source is paused) says why.
A refused action (Load now on a paused source, removing a source that is still in use) answers
with such a sentence too.

### Adding a source

**Add source** takes you through four steps. You can complete them without AI.

1. **Where the rows come from**: a web address with one of your saved connections (the
   credentials stay in Settings → Connections) and how it answers in pages (see Pages below), an
   integration and the tool that lists the rows, or a CSV, Excel, OpenDocument or JSON file you
   upload here, with the rows to skip above the table and, for a spreadsheet, the sheet.
2. **Preview and identifying columns**: the first page (at most `STUDIO_WH_INSPECT_ROWS` rows)
   with, per column, its type, how full it is, how many different values it has, and whether it
   could identify a row or be the change column (a column whose value goes up with every change).
   Tick the columns that identify a row, and choose what each load does; Next stays off until
   they are ticked.
3. **Where the rows go**: the technical name of the table, the columns to keep and their types,
   whether a full load marks the rows the source no longer has as deleted, and how often it loads
   (every so many minutes, or only when you load it).
4. **Check and add**: a test load maps the first page as a load would and counts the rows that
   would load and those that would be refused, with the reason in plain words. Nothing is written.

When the source refuses a read in the wizard, a sentence says what went wrong, with what the
source answered under **Details**.

**Add source** saves it as a draft: it loads nothing until you confirm it. The AI builder makes
sources with the same steps (`app_inspect_source`, `app_upsert_source`, `app_run_data_job`). The
AI may read the first page of a source that signs in (with a saved connection or an integration)
only after you confirmed that source; until then it asks you to. A source whose address,
connection, integration, tool or file changes waits for your confirmation again.

### The panel of a source

Click a source to open its panel: **Settings** (with where it reads: the address and the saved
connection, the integration and tool, or the file), **Preview** (read the first page now),
**Loads**, **Test** (a test load: what would load and what would be refused) and **Used by**
(relations, measures and datasets that read its raw table). **Edit** puts a request about this
source in the builder chat.

The menu next to it holds **Remove source** and **Erase a person**. Removing asks first, then takes
away the source and its raw table with its rows and cancels its waiting loads; while a relation,
measure or dataset still reads the table, nothing is removed and the answer names what reads it.
**Erase a person** is there when the raw table has subject fields (see Erasing a person's rows).

Columns that hold personal data (found by their name and by the privacy guard in their values)
are shown in the preview as their kind and counts, never their values: in the wizard, in the
panel and to the AI. A cell is scanned up to its first 400 characters, nested values included;
what the AI sees of a longer cell is cut there. When the privacy guard cannot be reached, every
filled text column counts as personal until it can. **The AI may read the values of person
columns** in Settings lets them through to the AI for this source; that switch is recorded in the
audit log. When the AI reads app rows, it cannot expand, filter or sort through a relation into a
raw table (it reads the raw table on its own instead), and a related app record it expands leaves
out that table's person columns.

## Pages

A source that answers in pages names how in its load block (`paging`), with the placeholder of
its address that takes the page (`param`):

- `offset`: the placeholder gets the row offset (0, 100, 200, …); `limitParam` gets the page size
  (`pageSize`, 100 when none is given). A page with fewer rows than that is the last.
- `page`: the placeholder gets the page number (1, 2, 3, …). A short or empty page is the last.
- `cursor`: the answer carries a token for the next page at `path`; the next request sends it back.
  No token: the last page.
- `link`: the answer carries the address of the next page at `path`; the load takes the value of
  `param` from it and keeps the host of the connector.

`maxPages` stops a load after that many pages. The run then shows as cut short, and the next
run goes on from the page after. A load that only changed rows are asked for (`incremental`) moves
its starting point on only when the last page is in, and a load that did not read every page from
the first to the last marks nothing as deleted.

## A file as a source

A CSV, Excel (`.xlsx`, `.xls`), OpenDocument (`.ods`) or JSON file among the app's files can be a
source too (`kind: "file"`). Its settings are on its `file` block:

- `skipRows`: rows above the table that are not part of it, such as a title or an export note.
- `headerRow`: `1` when the first row of the table names the columns, `0` when it does not; the
  columns are then called `col_1`, `col_2`, and so on, and the first row is data.
- `sheet`: the worksheet by name or by position (from 1); the first one when left out.

Column names become field keys in lower case with underscores (`Unit price (€)` becomes
`unit_price`, `orderId` becomes `order_id`; a web service's property names get the same keys), and
each row keeps its position among the file's rows in `_bf_row`.

The file is one of the app's files, so it is at most 25 MiB, the limit of an app's file. Its rows
are read and written a few thousand at a time; the file itself is read once and kept while the
load runs. A larger export (millions of rows) loads through a web service that answers in pages
(see Pages above).

For the next export, select the existing source and **Update source file**. Upload the
replacement and review its columns, matching keys and any rejected or duplicate rows in
the sample. The file must have the mapped columns and at least one usable row. Review any
warning about missing rows being marked as deleted. **Use this file** saves the replacement
for the next load. Confirm the source if needed and choose **Load now**. The table identity,
column mapping and transformations stay in place.

## A database as a source

Open **Data → Sources** and add a **Database** source. Choose PostgreSQL or
Firebird and select a saved connection or create one here. Give each database a
recognisable name. Use an account with read access to the tables or views you need.

**Test connection** makes a read-only check with the settings on screen. It does
not save a connection or import any rows. Saving checks the connection too. A
failed check leaves the form open so you can correct it. An existing Firebird
connection from Settings can still be selected.

You can search by schema and name and queue additional tables or views from the same
connection. Check the columns, key and load settings separately for each. Adding one draft
moves to the next table. Closing the wizard keeps drafts you already added. Confirm each
source before loading.

- **Read only, and never a query.** Bee Flow builds the statement itself from the table and
  columns you chose: every name is quoted for the database, every value is bound, and the read runs
  in a read-only transaction with a time-out (`STUDIO_WH_DB_STATEMENT_TIMEOUT_MS`) and a limit on
  rows per page and bytes per read. A person or the AI cannot type SQL into a source.
- **Only after you confirmed it.** Like every source it loads as you, with your connection, and only
  once you confirmed it; changing the table, the columns or the connection takes the confirmation
  away.
- **Where it may connect.** The address of Bee Flow's own databases, Redis, the sidecars and the
  object store is refused in every mode, link-local and cloud-metadata addresses too, and a private
  network address is refused in the cloud unless the operator lists the host
  (`STUDIO_WH_DB_ALLOWED_HOSTS`). The check resolves the name once and the connection goes to the
  address it checked.
- **One switch opens a door: `STUDIO_WH_DB_ALLOW_OWN_SERVER`.** It is off by default. Set to `1`, a
  database source may read ANOTHER database on the same PostgreSQL server as Bee Flow's own
  databases (a business database that shares the server). It does not open Bee Flow's own databases:
  the core database and the databases of the apps stay refused. But it does mean that anyone who may
  save a PostgreSQL connection in your installation can point a source at any other database on that
  server with the credentials they give, so turn it on only when every such person is trusted with
  that server, and prefer a separate server for the business database.
- **The host is pinned.** A source remembers the host its saved connection pointed at when it was
  set up. If the connection is later changed to point at another host, the source stops with a
  message until it is set up again, and the pinned host is a line in the access check before the app
  is published.
- **Only what changed.** With a change column (a time or number that goes up with every change) and
  the overlap you set, each load reads only the rows since the last one; the time zone of the source
  is part of the cursor, and a time written without a zone is read in it.

## Sent rows: a source that is pushed to

A source of kind "Sent to you" (`kind: "push"`, strategy `push`) has no address to read: another
system sends its rows. You paste one example row in the wizard; the columns of the table follow from
it, and you choose the column that says which copy of a row is newer (the **version**). In the
source's settings you make its address and a secret (shown once; only a fingerprint is stored). The
other system posts JSON (one row, a list, or `{ "events": [...] }`) to the address with
`Authorization: Bearer <secret>`.

- Rows arrive in any order: a copy of a row replaces the one in the table only when its version is
  higher, so the newest copy always wins.
- A delivery takes only the columns of the raw table; anything else it holds is dropped before it
  is stored. A delivery is accepted whole or refused whole.
- A wrong secret, an unknown address, a source that is not confirmed or is paused, and a warehouse
  that is off all answer the same 404. The limits are `STUDIO_WH_INBOX_*`.
- The waiting rows are a copy of data: they are erased with a person like the raw table, and dropped
  after `STUDIO_WH_INBOX_DAYS`.

## Refresh a source

In the source settings choose **Manual**, **Every 15 min**, **Hourly**,
**Every 24 hours** or enter a custom interval in minutes. The organisation's
minimum interval applies. Save your changes and confirm the source when requested.
An interval is measured from the preceding load. Use **Load now** for an immediate
refresh. Check the load history for the number of rows inserted or updated.

For example, load sales and stock separately. In **Transform**, group stock by
article before joining it to sales by article. This avoids repeating a sale for
every warehouse location. Check the preview and totals, then publish the model.
After a refresh compare the totals again, including a changed row and a new row.
If a database read fails, correct access to the source before retrying.

## How fresh a table is

The Sources tab shows how far behind its source a table is ("4 min behind") and never calls a table
that is loaded by polling live. The lag is now minus the newest change column value (read in the
zone of the source), or, without a time column, now minus the start of the last complete load; a
push source is behind by the age of its oldest waiting row. A schedule never loads more often than
`STUDIO_WH_MIN_POLL_SECONDS` (60).

Set a goal in the wizard or under **Settings**: how many minutes behind the table may be. You get one
message in the app and one mail when the table falls behind it, and one when it is up to date again;
both name only the table and how far behind it is. A table behind its goal also shows up in the watch
after a version goes live.

The `dataReady` trigger starts an action after a load changed rows of a table, once per load.

## Rows the source no longer has

A full load with `deletes: "reconcile"` remembers every key it reads. When its last page is in,
the rows of the raw table that it did not see are marked as deleted (`_bf_deleted_at`): the row
stays, and a later load that sees the key again clears the mark. When the rows to mark are more
than `STUDIO_WH_DELETE_GUARD_PERCENT` of the table (half, by default), nothing is marked and the
load fails with a sentence that says so (code `delete_guard`): a source that suddenly answers with
far fewer rows does not wipe the table.

A source that marks deleted rows itself, in a column of its own, uses `deletes: "tombstoneField"`
with `tombstone: { "field": "deleted", "values": ["yes"] }`. A row whose field holds one of those
values (without `values`: a yes, such as `true`, `1`, `yes` or `x`) is not written; the row of that
key in the raw table is marked as deleted instead, and counts as deleted in the run.

## When a load stops half-way

A load writes its rows in chunks and remembers after each page where it was. When the server
stops in the middle, the load starts again from that page: no row is written twice and none is
skipped. A source that answers "too many requests" or "unavailable" is asked again later; after
`STUDIO_WH_MAX_ATTEMPTS` tries, or after `STUDIO_WH_MAX_RUN_MS`, the run fails and says so.

## Rows a load refuses

A row without a key, or with a value that does not fit its field, is not written. The run counts
it, and keeps only the key, the field and the text of the cell, so you can see why; nothing else
of the row is kept. They are kept for `STUDIO_WH_REJECT_DAYS` days.

## Erasing a person's rows

A raw table can name its **subject fields**: the fields that say whom a row is about (an e-mail
address, a customer number). To erase someone, the owner of the app erases by key or by the value
of those fields, with **Erase a person** in the panel of its source or through
`POST /api/studio-apps/<app>/warehouse/tables/<table>/erase` with
`{"keys": [...]}` or `{"subject": "..."}`. The rows go, together with every copy the server keeps
of them, and the keys are remembered so that the next full load does not bring them back. Each
erasure is in the audit list.

A model table whose rows are the raw rows loses only the person's rows. One that groups, combines or
looks at neighbouring rows (a group, a union, a previous value or running total) is emptied and
filled again by its next refresh. A picture in time of the raw rows loses the person's rows of every
period and keeps everyone else's; any other picture in time is emptied, and its past periods cannot
be filled again. The preview of an erasure request says which of these happens to each table.

## Who a load runs as

A load runs as the owner of the app, checked again every time it starts. When the app moves to
another owner, or comes in with an installed Solution, its sources stay paused until the new
owner confirms them on the Sources tab.

## Organisations with zero-knowledge encryption

The server can read the data in raw tables: it is not covered by the zero-knowledge encryption
of an organisation. In an organisation with zero-knowledge encryption, loading stays off until an
administrator of the organisation accepts that declaration on the Sources tab. The acceptance is
in the audit list. When the wording of the declaration changes, an administrator accepts it again.
A managed organisation sees the same declaration, with loading on.

## New columns in the query editor

A model table's recipe gets a new column in three ways; each ends as a `derive` step that you save with the others, and nothing is saved before you do.

- **A formula you type.** The editor checks it a moment after the last key: the sentence of what is wrong with it, or how many rows it gives a value for, counted over the whole step.
- **Results you give.** "Add a column by giving results": type the result you want for a few rows. The server searches the formulas of the recipe language (text, number and date functions) by code, checks the best ones on every row and shows how many of your rows each one gives and how many rows get a value. No AI model is involved and your typed values stay on the server.
- **The assistant.** With `STUDIO_QUERY_AI_ENABLED` on, the builder chat can look at a table's steps (a few rows and the profile of the columns), check a column over the whole column and, once you confirm the card in the chat, save the steps. Columns that hold personal data reach the model as counts only, a step that filters or groups on one is refused, a formula over one is for you to write by hand, and every answer that sends rows is written to the audit list without a value. These tools are the owner's: a builder of the app, and a team run a builder started, get the owner-only answer, and over MCP only the owner's token reaches them (a save needs a confirmation card, which MCP cannot show).

The formula language: `coalesce`, `abs`, `round`, `greatest`, `least`, the date parts (`year`, `quarter`, `month`, `day`, `week`, `weekday`, `hour`), `date_trunc`, `make_date`, and the text functions `split_part`, `strpos`, `left`, `right`, `lpad`, `initcap`, `lower`, `upper`, `trim`, `length` and `concat`.

## History, pictures in time and pairs

- **Steps over rows.** "Add a running total, a rank or a share" adds a column worked out over the rows around each row: a running total, a rank (rows that tie share their place), the previous value, or a share of the total, each per the columns you pick and in the order of one column. The rows stay as they are. A table with such a step is always refreshed whole.
- **Keep history.** In the column panel of a table of things (one row per key), "Keep history" keeps what the column was and from when to when, next to the table, written by each refresh in the same transaction as the new rows (whole, in parts, a period, or held rows let through). A refresh that changes nothing writes nothing. Without a change date the history starts at the next refresh: what changed before is not known. With a date column that says when a row's values began, the first refresh fills the history from the rows. A measure with `asOf: "then"` splits by the value as it was on the row's date. An erase by key empties the history of the tables that read that raw table; it starts again at the next refresh. Switching history off for the last column removes the history kept so far, and removing the table removes it too.
- **Pictures in time.** The Pictures panel of a model table makes a new table that keeps a picture of it every day, week or month (stock, open invoices). A refresh within a period takes that period's picture again; earlier periods stay as they were taken, and a period of it is never rebuilt. `STUDIO_WH_PICTURE_KEEP_PERIODS` keeps only the latest periods. A sum or count over the pictures takes the last period of each group, never the periods added up.
- **Pairs.** A table with two links, one row per pair (a customer in a segment), can be marked in the Links panel as "one of these can be in several of those". A measure may then split by the other side. The rule: a row counts once in each group it reaches, so revenue per segment counts an order in every segment of its customer and the segments add up to more than the total; the total, and any one group, never count a row twice (a pair listed twice counts once). Splits across pairs are answered without variants, ranges, shares or last-value measures.

## A database of its own for app data

Raw tables live with the rest of an app's data: by default in the platform's core database,
next to chat, sign-in and the other platform tables. Loads and refreshes of many rows share that
database's connections and its clean-up with everything else, so above 20 GB of loaded data in
the core database the admin dashboard (**Licence & features**) shows a warning
(`STUDIO_APP_DATABASE_WARN_BYTES`).

A platform administrator gives app data a Postgres database of its own with
`STUDIO_APP_DATABASE_URL` (see [Environment variables](../self-hosting/env.md#deployment-mode),
with the statements for its user). At the next start the server moves every app's data there,
one app at a time, and an interrupted move goes on at the following start. The platform tables
stay in the core database, and every read and write of an app still checks there who owns it.
The same dashboard page names an app database that does not answer, a user of it with more rights
than app data needs, apps whose move failed, and a move that is running.

On a self-hosted server the separate database is optional. On Bee Flow's cloud, model tables need
it, with every app moved.

## Measured: the size of a data model

`STUDIO_WH_MAX_DATA_MODEL_BYTES` (default 4 MiB) caps the data model of an app with raw tables
or sources, as JSON. Measured on 2026-12-10:

| Data model | JSON size |
|------------|-----------|
| The largest of the 42 built-in templates (11 tables, 94 fields) | 17 KB |
| The median built-in template | 1.4 KB |
| 20 raw tables of 100 fields, 20 sources | 0.23 MiB |
| 100 raw tables of 100 fields, 20 sources | 1.13 MiB |
| 100 raw tables of 300 fields, 20 sources (every other limit at its default) | 3.39 MiB |

A field takes about 120 bytes in a raw table (a key, a name and a type) and 190 bytes on
average in the templates (up to 400 with options and descriptions). The default stays at 4 MiB:
it holds a model at every other limit, and it is far above what real models take. An
installation that lowers `STUDIO_WH_MAX_TABLES` or `STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE` can lower
it in step. `warehouseLimits.test.js` checks that a model at the other limits fits under it.

## Measured: loading at scale

`server/appStudio/warehouse/scale.test.js` loads a CSV file of 2,000,000 rows (64 MiB) through
the file source and a paged REST source of 500,000 rows (500 pages of 1,000) into a raw table, on
the Postgres app engine of the tests (PGlite, in-process). It runs only with
`STUDIO_WH_SCALE_TEST=1`. On a 32-core laptop, Node 22, 2026-12-10:

| Load | Time | Rows per second | Peak heap |
|------|------|-----------------|-----------|
| CSV, 2,000,000 rows | 74 s | 27,000 | 172 MiB |
| REST, 500,000 rows | 19 s | 26,600 | 126 MiB |

Every row arrived. The file's bytes are held once (outside the heap); its rows are parsed and
written one batch at a time (`STUDIO_WH_CHUNK_ROWS` rows per write), so the heap stays far below
the file's row count times a row's size. The test hands the reader the file directly: through the
product a file source's file is an app file of at most 25 MiB (about 800,000 rows of this test's
width), so 2,000,000 rows reach a raw table through a paged web service, not one uploaded file.
