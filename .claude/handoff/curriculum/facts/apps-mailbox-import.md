# Fact sheet — App Studio: mailbox connector and attached-file import (audience: builders)

Read from the working tree on `feat/learning-center-2` (2026-12-10). Strings from
`server/i18n/defaults/en/studio_mail_import.js`, `studio_apps_bi.js`, `studio_apps_tables.js`,
`app_studio.js`. Client: `agent-hub/src/components/admin/Studio/AppStudio/bi/connectors/`
(`MailboxFields.tsx`, `MailboxFileImportFields.tsx`, `MailboxImportPreview.tsx`, `MailboxImportLog.tsx`),
`bi/sync/SyncSettings.tsx`. Gate: App Studio (`app_studio`), building needs `manage_apps`.

## 1. Where

App in App Studio → header view **Data** → tables manager (**Tables**, **Rows**, **Relationships**,
**Connectors**, **People**) → **Connectors**. Empty: *"No connectors yet. Pick the apps and actions this app should pull data from."*
**Gets data from** — four kinds: **My mailbox** (badge *For inboxes*), **An app you already use**
(*Easiest*), **One of my Automations**, **Another system via its web address**.

## 2. The mailbox

- *"Reads mail into a table using the Google or Microsoft account you signed in to Bee Flow with. Your own inbox, or a shared one you have access to."*
  *"… there is no separate sign-in here."*
- **Mail provider** (Gmail or Outlook), **Mine (the account I signed in with)** / **A shared mailbox**
  (Outlook: Full Access + shared-mailbox permission; Gmail: a "send mail as" alias delivered to your box).
- **Folder or label** (*"Inbox, or Inbox/Orders"*; any case; nested with `/`), **Only mail matching (optional)**
  (`label:a label:b`, `label:a OR label:b`; in Outlook a label is a category).
- **Check access** (*"Confirms the mailbox is reachable before you rely on it."*) → *"Reachable — {mailbox}."*
- Mail options: **When new mail arrives** → **Run this action** (server-side, as the app owner, no
  send_email), **Keep mail for (days)**.
- Refresh: **Refresh schedule** (Every 2 / 5 / 15 minutes, Every hour, Every 6 hours, Once a day),
  **Refresh now**, *"Only fetch new mail"*.

## 3. Attached files into a table

**Import attached files into a table** — *"Excel, CSV, TSV or JSON files attached to mail in this folder become rows of a table. A file in new mail is imported by itself, once."*

Steps in the form, in order:
1. **Which files** — **File types** (*"None ticked takes them all."*), **Only files whose name contains (optional)**.
2. **Look at the newest file** — **Show the newest file** (*"The newest attached file that matches, with its first rows. Nothing is written."*); header row detection, **Another worksheet or header row**.
3. **Where the rows go** — **Rows go into** (**Choose a table…**) or **Create a table from this file** → **Create table**;
   **Columns** (Field / Column in the file / First value); *"A field takes the column with the same name."*;
   **Write the file name into**. *"Until there is a table, no files are imported."*
4. **Filter rows** — *"Only import rows for which this formula is true (optional)"*; `row.Description`,
   `row["Net price"]`, `fields.<field key>`.
5. **When a file comes again** — **Add every row** (*a file that comes twice is in the table twice*),
   **Update the rows that are already there**, **The file is the whole list** (*"… rows an earlier file brought that are no longer in the file are removed. Rows people added themselves always stay."*).
   **Rows are matched on**; *"Values are compared exactly as written: “00000010” is not “10”, and capitals count."*
   Without a ticked field: update mode adds every row; replace mode replaces the rows of the file before.

**Preview the import** (*"Reads the mailbox now and shows the rows the next sync would add. Nothing is written."*)
→ *"If it were imported now: {inserted} new, {updated} updated, {unchanged} unchanged, {removed} removed."*
**Import the newest file now**. *"Save your changes to import files and to see what was imported."*

## 4. The log

**Imported files**: *"{total} rows: {inserted} new, {updated} updated, {unchanged} unchanged"*, *Importing: {done} of {total} rows*,
*Skipped: {reason}* (the table is full, the file is too large, it did not pass the malware scan, no column matches a field of the table, …).
Empty: *"No file has been imported yet. A matching file in new mail is imported by itself at the next refresh. A file that is already in the mailbox is not: use “Import the newest file now” for it."*
An interrupted import: *"Importing the file again finishes it without adding any row twice."* **Import again**.
Limits (rows, MB, table size) are server settings: *"Your administrator can raise the limit."*
