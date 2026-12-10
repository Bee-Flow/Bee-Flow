---
title: Derived fields
---

# Derived fields

A list often arrives with several facts in one column: a description such as
`Touring bike alu 3x8 speed, 28 inch, 14.2 kg [R/L]` holds a frame material, the gears, a wheel
size, a weight and the codes of its accessories. To filter, sort and total on those you want
them as fields of their own. **Derive rules** on an app table do that: each rule reads a field
of the row and fills another field of the same row.

A derived field is an ordinary stored field (text, number, date, date and time, yes/no or
choice). It can be indexed, filtered and shown like any other. What makes it derived is that the
table's rules fill it, so nobody types in it: every run of the rules writes it again.

## When the rules run

| When | What happens |
|------|--------------|
| A [mailbox file import](./mailbox-apps.md#attached-files-into-a-table) writes rows | Every row gets the rules before it is written, also in the preview and in the import's dry run. |
| You run them over the table | A background run goes through the rows the table already holds, for when the rules came after the rows or were changed. |
| A person or an action writes a row | Nothing. The rules do not run on a form, an action step or a record written by the builder. Run them over the table afterwards when those rows need them. |

## A rule

A table holds at most 40 rules, in a list. They run in that order, each over all rows of a
batch, so a later rule can read what an earlier one wrote: pull the part with the codes out
first, then take it apart.

```json
{
  "id": "dr_wheel01",
  "kind": "regex",
  "from": "description",
  "target": "wheel_in",
  "patterns": ["(\\d+) ?inch"]
}
```

Every rule has an `id` (`dr_` and 6 to 12 lower-case letters or digits), a `kind`, the field it
reads (`from`) and the field it fills (`target`). A target is a stored field of the same table
that is not required and not unique (a rule may leave a row empty, or give two rows the same
value). A field the table's mailbox import matches rows on, a field its **Columns** setting
names a file column for, and the field it writes the file name into cannot be targets.

| Kind | What it does | Its own keys |
|------|--------------|--------------|
| `regex` | Takes the part a pattern captures. The first pattern that finds something wins. On a yes/no field it answers whether a pattern occurs. | `patterns` (1 to 20), `group` (default 1; 0 is the whole match), `flags` (default `i`: capitals do not matter), `pick`, `range`, `otherwise` |
| `keywords` | Gives the value of the first case one of whose patterns occurs: a category from words in a text. | `cases`: `[{ "value": "tyre", "patterns": ["tyre", "tire"] }]` (at most 100), `flags`, `otherwise` |
| `split` | One piece of a text cut on a separator. | `separator`, `position` (0 is the first piece, -1 the last), `trim` (default true) |
| `map` | Translates a code to a label. With `splitBy` it translates every piece of a list and joins them again; a piece the list does not know stays as written. | `values`: `{ "R": "Rack" }` (at most 500), `splitBy`, `join` (default `, `), `otherwise` |
| `expr` | A formula over the row's field keys, in the formula language of apps (`regexExtract` and `regexAll` take a pattern there). | `expr` (at most 2,000 characters); no `from` |
| `code` | A JavaScript function for what patterns cannot say. See [Code rules](#code-rules). | `code`, `targets`; no `target` |
| `link` | Fills a relation: looks the value up in a text field of another table and stores that row. See [Link rules](#link-rules). | `table`, `matchField`, `create` |
| `formula` | Splits the text of `from` into several fields with one formula. See [Split formulas](#split-formulas). | `formula` (at most 8,000 characters), `targets` (1 to 20); no `target` |

`pick` on a `regex` rule looks at every match instead of the first: `max`, `min`, `sum`,
`count` or `join` (the matches with a comma between them). `range: [min, max]` keeps only
numbers inside it, so a pattern for a wheel size does not take an article number. `otherwise` is the
value for a row where nothing matched. A row whose source field is empty gets nothing, not
`otherwise`: there was nothing to judge.

### Only for some rows

`when` makes a rule run for the rows where a field says so, and leaves the other rows as the
earlier rules made them:

```json
{ "id": "dr_wheel02", "kind": "regex", "from": "description", "target": "wheel_in",
  "patterns": ["(\\d+) ?in\\b"], "when": { "field": "wheel_in", "op": "isNull" } }
```

The operators are `matches` (a pattern), `eq`, `neq`, `in` (a list of at most 100 values),
`isNull` and `isNotNull`. A second rule on the same target with `isNull` on that target is a
fallback: it fills only what the first rule left empty.

### Patterns

Patterns are regular expressions, checked when the rules are saved and run by a linear-time
engine, so no pattern can stall an import on an unlucky text. That engine does not have:

- look-ahead and look-behind (`(?=…)`, `(?!…)`, `(?<=…)`, `(?<!…)`),
- back-references (`\1`),
- a repeat or an `|` inside a group that itself repeats.

Say "not followed by" with a second rule and `when` instead of a look-ahead. A table holds at
most 400 patterns over all its rules.

### What fits a field

The result of a rule is read the way the file import reads a cell: `12,5` and `12.5` are both a
number, `03-04-2026` is a date read day first. A result that does not fit (text in a number
field, a decimal in a whole-number field, a choice the field does not have) is not written: the
field stays empty for that row and the miss is counted. A rule never stops an import or a run.

## Trying rules before saving them

The try-out runs rules that are not saved yet over a few stored rows, or over rows you give it,
and writes nothing. Per row it shows the values the rules read, the values they would write and
why a rule gave nothing ("the result is not a number"), and per target field the share of rows
that got a value. A try-out takes at most 200 rows.

A proposal asks the organisation's fast AI model for rules. It sends up to 200 different
values of the one field you picked (each cut to 200 characters), what you asked for, the names
of the fields to fill and up to 50 values the current rules gave nothing for. Nothing else of
the table goes along, and nothing is stored. Every proposed rule passes the same check as a
saved one, a rule that fails it is dropped, and the answer says how much of the column the
proposal fills: it is measured on every different value of the field, up to 50,000 different
values from up to 500,000 rows (`STUDIO_DERIVE_EVALUATE_VALUES`, `STUDIO_DERIVE_SCAN_ROWS`). It proposes `regex`, `keywords`, `split` and `map`
rules, never code. The proposal is a starting point: read it, try it, then save it. It counts
towards the AI usage of apps, and the usage log holds no values.

## Running the rules over the table

A run over the stored rows:

- **Dry run first.** It reads the rows, compares what the rules give with what is stored and
  answers how many rows would change, with a sample of them before and after, and how often a
  rule gave no value that fits. It looks at the first 100,000 rows at most
  (`STUDIO_DERIVE_DRY_RUN_ROWS`) and says so when the table holds more.
- **The run itself is a background job.** It goes through the table 1,000 rows at a time, and
  writes only the rows whose derived fields differ, and only those fields. You can leave the
  page; the progress (rows done, rows changed, misses) is kept with the table.
- **One run per table.** Starting a second one while the first is going is refused.
- **Not all or nothing.** Every 1,000 rows are saved together. When a run stops halfway (an
  error, a restart of the server) the rows it did keep their new values and the run shows as
  failed or interrupted. Running it again does the rest: a row that already has its values is
  not written twice.
- **No record triggers.** As with an import, a run over 300,000 rows never becomes 300,000
  trigger runs.
- **Emptied when no rule fills it.** A derived field belongs to its rules. A value from an
  earlier run that no rule gives any more is cleared.

Measured on a laptop: a reference set of 15 rules over 250,000 rows takes about 6 seconds of
rule time, and one code rule over 25,000 rows about 0.2 seconds besides the start of the
sandbox. Reading and writing the rows comes on top of that.

## In a mailbox file import

Rules run on every row the import writes, after the file's columns are mapped to fields:

- A rule reads the row as the file gives it. A rule whose source is a stored field the file
  has no column for is **skipped for that file** and its target is left alone, instead of being
  emptied for every row.
- A file column that happens to carry the name of a derived field loses to the rule: the rule's
  value is stored.
- A miss (a rule that gave no value that fits) is counted per file and shown under **Imported
  files** ("12 times a rule could not fill its field, left empty"). It never skips the row or
  the file.
- With "update the rows that are already there", a row whose file values and derived values
  are both unchanged is still not written.

## Link rules

A `link` rule fills a single relation field. It looks the source value up in `matchField`, a
text field of the table the relation points at, and stores the row it finds:

```json
{ "id": "dr_supplier1", "kind": "link", "from": "supplier_name", "target": "supplier",
  "table": "tbl_suppliers", "matchField": "name", "create": true }
```

With `create: true` a value that has no row yet gets one (only `matchField` is filled). Each
different value is looked up once per file or run, not once per row.

- A dry run, a preview and a try-out create nothing; a row that would be created shows as
  `(new)`.
- When a file fails and its rows are taken back, the rows this file's link rules created are
  taken back too.
- "The file is the whole list" removes rows of the imported table only. It never removes a row
  of a linked table.
- Rows a run over the stored rows created stay when that run stops halfway.

## Split formulas

A `formula` rule takes one text apart in one go. The formula is written in the formula language
of apps; it reads `value`, the text of `from` (nothing when the field is empty), and `row.<key>`
for another field of the row, and it gives an object with a value per target:

```json
{
  "id": "dr_split01",
  "kind": "formula",
  "from": "description",
  "targets": ["maker", "code", "poles", "current_a", "colour"],
  "formula": "{ maker: word(value, 1), code: hasDigit(word(value, 2)) ? word(value, 2) : null, poles: unit(value, \"P\"), current_a: unit(value, \"A\"), colour: pick(value, { WHITE: \"white\", WIT: \"white\", BLACK: \"black\" }) }"
}
```

For `TORVEL 310.04 SWITCH 2P 16A WHITE` that gives maker `TORVEL`, code `310.04`, poles 2,
current 16 and colour `white`; for `VANTRO socket black` it gives the maker and the colour and
leaves the rest empty. A key the formula does not give leaves its field empty, a key that is
not in `targets` is not written, and each value is read for its field as under
[What fits a field](#what-fits-a-field). An answer that is not an object counts as a miss.

These functions find the pieces without a regular expression. Text matching ignores capitals.

| Function | Gives |
|----------|-------|
| `words(text, "separators"?)` | The pieces between spaces, or between any of the characters given |
| `word(text, n, "separators"?)` | Piece `n`: 1 is the first, -1 the last |
| `before(text, sep)`, `after(text, sep)` | The text before or after the first `sep`, trimmed |
| `between(text, a, b)` | The text between the first `a` and the next `b` |
| `unit(text, "A")` or `unit(text, ["MTR", "M"])` | The number written right before a unit: `16A`, `2,5 mm2`, `230 V` (not in `16AX`) |
| `numbers(text)` | Every number in the text, a comma or a dot before the decimals |
| `pick(text, { WORD: "label", … })` | The label of the first word of the table that occurs as a word of its own; a list gives the word itself |
| `pickAll(text, { WORD: "label", … })` | The label of every word that occurs, each once |
| `hasDigit(text)` | Whether the text holds a digit (a code does, a plain word does not) |

All of them give nothing when they find nothing, so a field stays empty rather than wrong.
`regexExtract` and the other functions of the language can be used in the same formula.

A formula that reads only `value` is worked out once per different text of the column, so a
column with many repeats runs fast. In the **Split a column** wizard, pick **Formula**: the
editor shows what the formula gives on the sample values as you type, its object's keys become
the fields, and **Let the AI write it** asks the model for a formula (it sees the same values a
proposal does), measures it on the column and asks once more when it fills nothing.

## Code rules

For what patterns and formulas cannot say, a `code` rule holds one function:

```js
function derive(row) {
  const parts = String(row.description || '').split(',');
  return { piece_count: parts.length, last_part: parts[parts.length - 1].trim() };
}
```

`targets` lists the fields it may write (at most 20); anything else it returns is dropped. The
function runs in the same sandbox as an app's code step: an isolate of its own, without
network, files or access to the app. It gets one row and returns values. Rows go in by batches
of at most 1,000, with a CPU budget per batch (`STUDIO_DERIVE_CODE_CPU_MS`). A row whose
function throws counts as a miss for that row; a batch the sandbox refuses counts for every row
of it. A table holds at most 5 code rules, and the declarative kinds are the better choice
where they can do the job: they are faster on a large table and readable in the rule list.

Give a code rule a `from` when it depends on one field: it is then skipped for a file that
lacks that column, like the other kinds.

## With the AI builder and the Studio MCP

- `app_upsert_table { tableId, fields, derive: [...] }` saves the rules of a table. `derive`
  given replaces them, `null` removes them, left out keeps them.
- `app_run_derive { tableId }` is a dry run of the saved rules. With `rules: [...]` it tries
  rules that are not saved yet, `dryRun: false` starts the run and `status: true` reads how far
  it is. In the builder chat the real run waits for your confirmation, like every write to
  existing rows.

Both are for the app owner only. The rule shapes are in the catalogue as `tableOption.derive`.

## The API

All four are for the app owner, need the manage-apps permission and have a rate limit of their
own. `:id` is the app, `:tableId` the table.

| Request | What it does |
|---------|--------------|
| `POST /api/studio-apps/:id/data/tables/:tableId/derive/run` with `{ "dryRun": true, "sample": 20 }` | The dry run: `{ dryRun, rows, wouldChange, sample: [{ id, before, after }], errors, total }` |
| `POST …/derive/run` with `{}` | Starts the run: `202 { jobId, status: "running" }`, or `409` with code `derive_busy` |
| `GET …/derive/run` | The newest run: `{ job: { jobId, status, rows, done, changed, errors, startedAt, endedAt, failedStep? } }`, or `{ job: null }`. `status` is `running`, `done`, `failed` or `interrupted`; a failed run names the step it stopped in (`read`, `rules`, `write`, `details` or `unavailable`). |
| `POST …/derive/try` with `{ "rules": [...], "rows": [...] }` or `"sample": 20` | `{ rows: [{ input, output, errors }], fill: { "<target>": 0.93 } }`; rules that could not be saved answer `422` with code `invalid_rules` |
| `POST …/derive/propose` with `{ "from": "description", "goal": "...", "targets": [...], "unmatched": [...], "mode": "ai" }` | `{ rules, fields, fill, sampled }`; `fields` are the fields the rules need that the table does not have yet. `mode` is `ai` (rules from the model), `static` (fixed rules, no model) or `formula` (one split formula from the model) |

## Settings

| Variable | Default | Meaning |
|----------|---------|---------|
| `STUDIO_DERIVE_DRY_RUN_ROWS` | 100,000 | Rows a dry run looks at; `0` looks at all |
| `STUDIO_DERIVE_FAILURE_SAMPLE` | 20 | Failures of the rules (row, rule, field, reason) a mailbox file import keeps per file and shows in its log; `0` keeps none |
| `STUDIO_DERIVE_EVALUATE_VALUES` | 50,000 | Different values of a column a proposal is profiled and measured on; `0` is no limit |
| `STUDIO_DERIVE_SCAN_ROWS` | 500,000 | Rows a proposal reads to find those values; `0` is no limit |
| `STUDIO_DERIVE_CODE_CPU_MS` | 5,000 | CPU milliseconds a code rule gets per batch of rows (the sandbox allows at most 10,000) |
| `STUDIO_DERIVE_SLOT_WAIT_MS` | 600,000 | Milliseconds an import or a run waits for a free sandbox slot before its code rules count as missed (a try-out and a dry run wait 5 seconds) |
| `STUDIO_APP_DERIVE_RUN_RPM` | 6 | Runs and dry runs per person and app per minute; `0` is no limit |
| `STUDIO_APP_DERIVE_TRY_RPM` | 60 | Try-outs per person and app per minute; `0` is no limit |
| `STUDIO_APP_DERIVE_PROPOSE_RPM` | 10 | Proposals per person and app per minute; `0` is no limit |
