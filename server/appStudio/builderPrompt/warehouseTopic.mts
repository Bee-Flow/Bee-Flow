/**
 * App Studio builder: the topic `warehouse`, how the builder brings data in at scale: sources that
 * load raw tables. Served on request (app_inspect_catalog {components:["topic:warehouse"]}); the
 * full prompt's CONNECTORS line points here (builderPrompt.js). This file is the one writer of the
 * topic: later parts add their steps through it.
 */

export const WAREHOUSE_TOPIC = `WAREHOUSE (loading data at scale: app_list_saved_connections, app_inspect_source, app_upsert_source, app_run_data_job, app_list_data_runs, app_remove_source).
A SOURCE is a connector with a load block that fills a RAW table: the rows as the source gave them, readable by the owner only, never bound to a screen. A source loads in the background, on a schedule or on "Load now", after its owner confirmed it in the Sources tab. Every tool refuses while loading at scale is off for the organisation (it says so): tell the user, nothing was read or written.
CREDENTIALS NEVER: a source names one of the owner's saved connections (app_list_saved_connections, names only). Without one, tell the user to connect it in Settings → Connections; never ask for a key or a password.
THE ORDER:
1. INSPECT: app_inspect_source { sourceId } reads the first page and proposes column types, a key (keyCandidates) and a cursor (cursorCandidates). Columns with personal data come as a profile only (their kind and counts), never their values; mark them in subjectFields. A column with "format" writes its dates or numbers another way ("10-01-2026" day first, "6588,83" with a decimal comma): copy that format into load.formats { <key>: format } at step 3, or every row of it is refused; with "formatAmbiguous" ask the user whether it is day or month first (or which decimal sign). A column in "renamed" is read under its new key.
2. PROPOSE the layers in plan mode: which raw table, which key, full or incremental, and what later reads it. Let the user agree.
3. MAP: app_upsert_source { kind, connection, table: { key, fields, subjectFields }, load: { strategy, key, cursor?, paging?, deletes?, schedule?, formats? }, dryRun: true } checks it; without dryRun it saves a DRAFT after the user confirms in the chat. strategy "full" reads everything each time (deletes "reconcile" marks rows the source no longer has; a file source with a delete column uses deletes "tombstoneField" with tombstone: { field, values? }); "incremental" reads from a cursor field; "append" only adds.
4. TRIAL: app_run_data_job { sourceId, mode: "trial" } maps the first page as a load would and writes nothing: fix every reject and a missing key before a real load.
5. SAVE and CONFIRM: the owner confirms the source in the Sources tab; until then it loads nothing.
6. CHECK: app_run_data_job { sourceId, mode: "run" } (after the user confirms in the chat), then app_list_data_runs until the run is done; a failed run has an errorCode and a sentence.
7. SCHEDULE: load.schedule { everyMinutes } (5 or more) on the source.
READ the rows of a raw table with app_query_data { tableId }: at most a few rows, personal columns as a profile. app_get_data_model { view: "overview" } lists the tables, raw tables and sources by layer; { view: "object", object } shows one.
REMOVE with app_remove_source { sourceId }: the source, its raw table and its rows go after the user confirms; refused while something reads the table.`;
