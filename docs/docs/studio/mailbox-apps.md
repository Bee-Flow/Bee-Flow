---
title: Mailbox apps
---

# Mailbox apps

An app can read a Gmail or Outlook mailbox and show it as a work queue: a table of
conversations, a table of messages, a table of attachments, and a reading pane. This page
covers what the connector writes, how the reading pane shows it, and how an app can
process new mail by itself.

## The connector

Add a **Mailbox** connector in **Data → Connectors**. It reads with the Google or Microsoft
account you signed in with (no separate sign-in), as the app owner, on a schedule. With
**group into conversations** switched on it fills three tables:

| Table | One row per | Key columns |
|-------|-------------|-------------|
| Conversations | conversation | `thread_key`, `subject`, `requester_email`, `last_message_at` |
| Messages | message | `provider_message_id`, `thread_key`, `direction`, `body_text`, `body_html` |
| Attachments | attachment | `provider_attachment_id`, `filename`, `mime_type`, `is_inline`, `content_id`, `file` |

The shipped table shapes are offered when you create the tables. A sync writes only the
columns a table has, so a table you trimmed or built by hand keeps working. You do not have
to make the messages table yourself: a mailbox connector saved without one gets a
**Messages** table with the standard columns. The connector needs it to remember which mail it
has already seen.

**Folder or label** takes the name you see in Outlook or Gmail, in any case: `Beeflow`,
`Postvak IN`, or a path such as `Inbox/Orders` for a folder inside another. In a shared
mailbox the folder is looked up in that mailbox. A name that does not exist is reported with
a few folder names that do.

**Test it** (after saving) reads the mailbox now and shows the newest messages as the rows
they would become: subject, sender, when it arrived, and each attached file with its type.
**Check access** also checks that the folder exists. When something goes wrong you see one
plain sentence (no access to the shared mailbox, no such folder, the sign-in expired, the
provider is busy); the provider's own code sits under *Technical details*.

Attachments are stored as a pending descriptor: nothing is downloaded during the sync.
The first person who opens a file (or an AI step that reads it) fetches it, and it is
scanned and stored in the app owner's storage like any other upload.

## Attached files into a table

A mailbox connector can also read the files attached to new mail into one of the app's
tables: an order list in Excel, a price file in CSV. Switch on **Import attached files into a
table** on the connector and pick the table. The AI builder and the Studio MCP set the same
thing up with `app_set_mailbox_import`, and show what would come in first with
`app_preview_mailbox_import`. Both are for the app owner only: the connector reads the
owner's mail. A connector the builder creates reads your own mailbox or a shared one you have
access to, in the folder it names, keeps no mail bodies and keeps the mail for 30 days.

The settings are numbered steps: which files, look at the newest file, where the rows go, and
what happens when a file comes again.

| Setting | What it does |
|---------|--------------|
| Rows go into | The table the rows are written to. Not the table the mail itself goes into. |
| File types | `.xlsx`, `.xls`, `.csv`, `.tsv` and `.json` (a list of records). None ticked takes them all. |
| Only files whose name contains | A piece of the file name, any case. |
| Worksheet | A name, or a position from 1. Empty: the first worksheet. A CSV, TSV or JSON file has one. |
| Header row | The row with the column names, from 1. Rows above it are ignored, empty rows skipped. |
| Columns | A field takes the column with the same name (case, spaces and punctuation ignored). Name another column for a field where the file calls it something else: after **Show the newest file** you pick it from the columns of that file, with its first value next to it. A column no field takes is ignored and listed in the preview. A field no column fills stays empty. |
| Write the file name into | A text field that gets the name of the file each row came from. |
| When a file comes again | One of three: **Add every row** (every row of every file is added), **Update the rows that are already there**, or **The file is the whole list**. |
| Rows are matched on | With the second and third choice. The field (or fields) that identify a row, such as an article number, or article number and supplier. A row whose value is already in the table is updated (only the fields the file fills, and only when something changed); a new value is added; nothing is added twice. A value that is twice in the file keeps its last row; a row without a value is skipped and counted. Values are compared exactly as written: `00000010` is not `10`, and capitals count. Until a field is ticked, every row is added. |
| The file is the whole list | Like updating, and rows that an earlier file of this import added and that the new file no longer has are removed. Rows people added themselves are never removed, and nothing is removed when the new file could not be read completely. With no field ticked each file replaces the rows of the file before it. |

**Preview the import** (after saving) reads the mailbox now and shows, per file, the first rows
as they would land in the table, which column fills which field, and which columns are ignored.
With a match or "the file is the whole list" it also counts what the import would do: how many
rows are new, updated, unchanged and removed. Nothing is written. When the newest matching file
came with mail an earlier sync already took in, the preview says so and points to **Import the
newest file now**.

**Imported files** (after saving, at the top of the import) lists the newest files the import handled, scheduled syncs
included: a file that came in with its counts ("310,204 rows: 1,512 new, 3,870 updated, 304,822
unchanged"), a large file on its way in ("Importing: 120,000 of 310,000 rows"), or a file that was
skipped with the reason and the numbers of the limit it hit ("it has 312,400 rows and the import
takes at most 100,000"). A skipped file has **Import again**: it is fetched from the mailbox once
more and imported with the settings and limits that hold now (owner only).

A sync imports a file only when it finds its mail for the first time. When the file import is
switched on after the mail was already synced, **Import the newest file now** brings the newest
matching file in the mailbox in anyway (owner only). A file the list already shows as imported is not imported a
second time, and a file whose mail the next sync has not picked up yet is left to that sync.
**Show the newest file** says whether the file it shows was imported already.

So a list that never arrived does not go unnoticed. The AI builder sees the same list in the
answer of `app_preview_mailbox_import`. Per connector the newest 200 are kept
(`STUDIO_MAIL_IMPORT_LOG_KEEP`); the list goes with the connector and with the app.

### See the file first, and make a table from it

**Show the newest file** reads the newest attached file that matches the settings (file
types, name filter) and shows the mail it came with, its worksheets (pick one), the header
row it found (a title line above the table is skipped) and the first rows. The import itself
reads the column names from row 1 unless **Header row** says otherwise: when the file has them
further down, **Use row N** takes the row that was found. It works before
the import has a table, and nothing is written.

**Create a table from this file** proposes a table: a name from the file or sheet, and one
field per column with a type detected from the values of the first rows (not only the first
one): whole number, decimal number, amount (a currency sign or format), percentage, date
(ISO, `dd-mm-yyyy`, `dd/mm/yyyy`, a date cell, or an Excel serial under a date header), date
and time, yes/no, e-mail, web address, long text and text. An empty column is text; a column
with a few repeating values can be made a choice. Numbers written the Dutch way (`1.234,56`)
and the English way (`1,234.56`) are both read. Rename fields and change types, then confirm:
the table is added to the app and the import points at it, column by column. Save to keep it.

With a table already chosen, the preview shows per column which field it lands in, the
columns no field takes, and how many values would not fit their field's type (those stay
empty). The AI builder does the same with `app_preview_mailbox_import` without a `tableId`,
and `app_set_mailbox_import` with `createTable: true` (optionally `tableName`, `columnKinds`,
`columnNames`, `skipColumns`).

The file passes the same checks as on import before it is read (type, size, the bytes, the
malware scan), and only the app owner can see it.

### One column with several facts in it

A file often has a column that holds more than one thing: a description with a size, a colour
code and a type in it. Derive rules on the table split it into fields of their own: a rule
reads one field of the row and fills another, with a pattern, a list of keywords, a separator,
a code list, a formula or a small function. The import runs the table's rules on every row
before it writes it, in the preview too; a rule that cannot fill its field for a row leaves it
empty and is counted under **Imported files** ("12 times a rule could not fill its field, left
empty"), and never skips the row or the file. For rows that were imported before the rules
existed, run the rules over the table once. [Derived fields](./derived-fields.md) has the rule
kinds, how to try them and what a run does.

### Only some rows of a file

**Filter rows** takes a formula, in the same language as a split formula, that decides per row
whether it is imported. It reads `row.<column>`, the row of the file by the column names of its
header row (`row["Net price"]` for a name with spaces), and `fields.<field key>`, the value the field
would get. A row is imported when the formula gives true (or any value that is not empty, 0 or
false). For example, only the switches and sockets of a price list:

```text
pick(row.Description, ["SWITCH", "SOCKET"]) != null
```

or only one maker's rows above a price: `row.Maker == "TORVEL" && row["Net price"] >= 10`.

A row the filter leaves out is never written and never reaches the table's rules. **Show the newest
file** and **Preview the import** show only the rows the filter keeps: they read on through the file
until they have them (at most `STUDIO_MAIL_IMPORT_FILTER_SCAN` rows) and say how many of the rows
read passed ("48 of the first 1,200 rows pass the row filter"). The type detection of **Create a
table from this file** looks at those rows too. After a change to the filter, show the newest file
again to see its effect. **Imported files** counts the rows left out per file ("1,875 rows left out by the filter"). A filter that fails on a row (a
function that refuses the value) leaves that row out too. The log counts those and shows the
first few with their row number and the reason. The other rows are imported, and **The file is the
whole list** skips all deletions for that file. **Import
again** and **Import the newest file now** use the filter as it is saved now. With the AI builder,
`app_set_mailbox_import` takes it as `rowFilter`.

How it behaves:

- **Once per mail.** A mail's files are imported on the sync that finds the mail for the first
  time, before the mail itself is written. Mail already in the connector's table is not imported
  again. The first sync takes the mail of the lookback window (7 days by default). The connector
  must keep its mail at least as long as it looks back, or a mail that was deleted and found again
  would count as new.
- **Large files.** A file is read twice, in batches of 1,000 rows: once to count its rows and check
  its header, then to write them. Hundreds of thousands of rows are fine; memory follows the
  file's distinct text, not its rows. Measured on a generated price list of 300,000 rows × 7
  columns (a laptop, the SQLite engine): the CSV imported with a match in about 10 seconds, the
  same list again with 1% of the prices changed in about 5 seconds (3,000 rows updated, the rest
  not touched); as `.xlsx` the first import took about 30 seconds.
- **A file is all or nothing.** When a batch fails (a full table, a refused value), every row the
  file added is taken back and the file is reported. With a match, rows it updated before the
  failure keep their new values; importing the file again brings the rest in line. A cell that
  does not fit its field (text in a number field) is left empty; numbers like `1.234,56` and
  day-first dates like `03-04-2026` are read the way they are written in Europe.
- **No row twice, also after an interruption.** When the server stops in the middle of a file,
  Imported files says how far it got ("stopped after 120,000 of 310,000 rows"). Importing it again
  (with **Import again**, or the next sync finding the mail again) first removes the rows that
  unfinished attempt added, then imports the whole file. With a match nothing needs removing: the
  rows are matched and the rest is added.
- **The table limit holds exactly.** Without a match or a row filter the whole file is checked
  against it before anything is written; with either, each batch's new rows are counted before the
  batch is written.
- **No record triggers.** An import does not start the table's record triggers, so a list of
  300,000 rows never becomes 300,000 runs.
- **A file that cannot be imported is skipped**, and the sync summary and the preview say why:
  not the type its name says, over the size or row cap, a malware hit, no header row, a worksheet
  that is not there, no column that matches a field, or the table refusing the rows (a required
  field left empty, a full table). The other files of the same sync still go in; **Import again**
  under Imported files tries the file once more.
- **A passing mail-provider failure** (busy, unreachable) ends the sync before anything is written,
  so the next sync finds the same mail new and tries again. After three failed syncs in a row the
  file is skipped like the ones above, so one stuck attachment cannot hold the mailbox back.
- **Every file is checked like an upload** before it is read: the type by its name, the size before
  and after the download, the bytes must be what the name says, and the malware scan. Nothing of a
  file reaches a log; the log line holds counts and problem codes only.
- **Access is checked at every sync.** The mailbox is read as the app owner each time; an owner who
  lost access to a shared mailbox gets the provider's refusal, and nothing is imported.

| Variable | Default | Meaning |
|----------|---------|---------|
| `STUDIO_MAIL_IMPORT_MAX_FILES` | 25 | Files one sync imports; the rest are reported and skipped |
| `STUDIO_MAIL_IMPORT_LOG_KEEP` | 200 | Files per connector the import log keeps; `0` keeps all |
| `STUDIO_MAIL_IMPORT_MAX_FILE_BYTES` | 100 MB | Bytes of one file; a bigger one is not downloaded |
| `STUDIO_MAIL_IMPORT_MAX_ROWS` | `0` | Rows of one file; a file with more is skipped whole. `0`: the table's own limits apply |
| `STUDIO_APP_MAX_ROWS_PER_TABLE` | 1,000,000 | Rows one table of the app may hold |
| `STUDIO_APP_MAX_DB_BYTES` | 256 MB (SQLite), 2 GB (Postgres) | Size of the app's database |
| `STUDIO_MAIL_IMPORT_SAMPLE_ROWS` | 500 | Rows of a file the type detection reads |
| `STUDIO_MAIL_IMPORT_PREVIEW_ROWS` | 20 | Rows of a file **Show the newest file** shows |
| `STUDIO_MAIL_IMPORT_FILTER_SCAN` | 5,000 | With a row filter, rows of a file **Show the newest file** and **Preview the import** read to find the rows it keeps |
| `STUDIO_MAIL_IMPORT_FILTER_SAMPLE` | 20 | Rows a row filter failed on that the log keeps per file (row, reason); `0` = none |
| `STUDIO_MAIL_SAMPLE_MESSAGES` | 10 | Messages **Test it** shows |

`0` means no cap of its own. The live spreadsheet mirror keeps its own read cap of 10,000 rows;
the file import does not use it.

## Showing a conversation

The `message_thread` component is the reading pane. For a mailbox:

- `attachmentsSource` is a records binding on the attachments table, `attachmentMatchKey`
  is `provider_message_id` (the id both tables carry), and `attachmentLabelKey` is `filename`.
- `attachmentFileKey` is the file column of an attachment row (`file`). A chip with a file
  opens it in a new tab. The **onAttachmentClick** event fires instead when it is wired,
  with `{ item: <the attachment row> }`, for example to fill a `file_preview`.
- `inlineContentIdKey` is the column holding the Content-ID (`content_id`). With
  `attachmentFileKey` set, the `cid:` images in an HTML mail are shown from the app's own
  files instead of being blocked.
- Pictures, stylesheets and fonts from the web in an HTML mail are not loaded: a sender
  would learn who opened the mail, and when. A notice above the mail offers **Show images**,
  which loads them for that one message.

### Inline images

A logo in a signature or a pasted screenshot is an inline image. It is stored as an
attachment row with `is_inline` true and its Content-ID in `content_id`. The materialize
endpoint (`POST /api/studio-apps/:id/data/attachments/materialize`) refuses inline images
unless the body says `"inline": true`, and then only for png, jpeg, gif and webp; an
inline SVG stays refused. The bytes are checked against the file type as for any
attachment.

### Apps built before `content_id` existed

The sync fills `content_id` only when the attachments table has that column. An existing
app keeps syncing without it; inline images then stay blocked in the reading pane. To
turn them on, add a **text** column with the key `content_id` to the attachments table
(Data → Tables, or `app_upsert_table` over MCP). The next sync fills it for the
attachments it sees again.

## Processing new mail automatically

By default an app acts only on a click. A mailbox connector can also run **one app action
for every new row** after a sync, on the server, with the new row in scope as `item`:
summarise an incoming request with an AI step, set a status, log it to another table.

Set it in the connector editor under **When new mail arrives**, or over MCP with
`app_set_mailbox_hook`. When the AI builder in the app editor sets it, the chat asks you to
confirm first. The setting on the connector is:

```json
"onNewRecord": { "actionId": "act_triage", "target": "inbound_message" }
```

- **`target: "thread"`** runs once for each new conversation (needs **group into
  conversations**). A new message in a conversation you already have does not run it.
- **`target: "inbound_message"`** runs for each new message that came **in**; mail the
  team sent does not run it.

It is **off** by default. Clear it by choosing *Nothing* (or `actionId: null` over MCP).

### What the action may contain

The action runs without anybody pressing a button, so it may only hold steps that run on
the server and do not reach a person: `create_record`, `update_record`, `ai_generate`,
`ai_extract`, `kb_query`, `dataset_query`, `file_intake`, `generate_file`, `fill_document`,
`generate_presentation`, `generate_document`, `redact_pdf` and `code`, with `condition`, `switch`, `try`, `return`
and `raise_error` around them. A mailbox hook does not run `loop`,
`while`, `parallel`, `wait`, `call_action` or `http_request`. Results
pass from step to step through `resultVar`, as in a click.

**`send_email` is never allowed**, so nothing mails automatically by accident. The same goes
for `run_automation`, `request_approval`, `delete_record`, `ai_browse` and the steps that only
make sense in a browser. Replies stay a button that a person presses. This is checked when
the app is published (an action with a refused step fails validation, naming the step), when
the hook is set over MCP, and again right before every run, because the action may have been
edited after the connector was saved.

### How it runs

- After the sync, once its claim is released, so a slow model call never holds the connector.
- As the app owner, through the same executor as a click: row access, quotas and the AI
  budget apply. Only the published copy of the action runs: an app that is not published runs
  no hook, and a change to the action takes effect when you publish it.
- Rows are processed one at a time. A failing step ends that row's run; the next row still
  runs. An error never fails the sync.
- Only **new** rows count. Mail already in the table when you switch the hook on is not
  processed. The first sync of a new connector does not run the action either: it fills
  the table with the mail of the lookback window, which was already there. From the next
  sync on, every new row counts.

### Limits

| Variable | Default | Meaning |
|----------|---------|---------|
| `STUDIO_MAILBOX_HOOK_MAX_PER_SYNC` | 50 | Most runs one sync of one connector starts |
| `STUDIO_MAILBOX_HOOK_MAX_PER_MINUTE` | 60 | Most runs one app starts within a minute |

`0` means unlimited. A row over a cap is **not** retried, because a later sync no longer
finds it new; it is recorded as `skipped_limit`.

### The run log

Every run leaves one line in the audit log: `studio_app_mailbox_hook_ok`, `_failed`,
`_refused` (the action was not allowed at run time) or `_skipped_limit`, with the app, the
connector, the action, the id of the row and a short error. The mail itself is never
copied into the log. The steps leave their own usage records (for example the AI calls), as
they do on a click.
