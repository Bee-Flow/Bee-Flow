---
title: "0058: Files and run logs are always encrypted; a column of structured data is encrypted only when it is marked sensitive, and then keeps exact filters through a blind index"
description: Why structured data is encrypted per column and on request, what a sensitive column still supports, how switching converts the rows already there, and why the knowledge base stays plaintext.
---

# 0058: Always-encrypted files and logs, opt-in sensitive columns

**Status:** accepted, in effect. **Code:** `server/core/dataEngine/sensitiveFields.mts` (what the compiler allows on
a sensitive field, the sibling column), `server/stores/lib/sensitiveFieldModel.mts` (the model side, the placeholder
the compiler binds), `server/stores/lib/sensitiveEngine.mts` (sealing, the blind index, opening what comes back),
`server/stores/sensitiveColumnConversion.mts` (switching a field on or off), `server/security/scopeSeal.mts` and
`server/security/chunkedSeal.mts` (the always-encrypted surfaces), `server/core/kb/encryptedSources.mts`, and in
agent-hub `SensitiveSwitch.tsx` and `api/queries/sensitiveColumns.ts`.
**Enforced by:** `server/stores/sensitiveColumns.pg.test.js` (sealed at rest, exact filters through the index, refused
operators, a conversion that stops halfway and continues, both forms readable while it runs), `SensitiveSwitch.test.tsx`,
`server/security/automationsGate.jobs.pg.test.js` (background work on a sensitive table on zero-knowledge).

## Context

Studio tables and datatables are queried by the database: sorting, ranges, aggregates, text search, formulas. Sealing
every column would break all of that for every table, while most columns (a status, a date, an amount) are not what
an organisation needs to keep from the server. Files and run logs are different: the server never queries inside
them, and they often hold the most sensitive material (attachments, recordings, the input and output of each step of
an automation).

## Decision

- **Always encrypted, under the key of their scope (0057):** chat attachment originals, generated images and large
  extractions; meeting audio (sealed in chunks, so a recording streams and a range opens only what it covers); the
  remaining transcript fields; automation run steps, full outputs, generated files and form uploads; Cowork results,
  review fields, run context and activity; Studio app files, record event snapshots and cached dataset results. New
  writes are sealed at once; a conversion job seals what was stored before, and reads accept both forms meanwhile.
- **Structured data: sensitive per column, on request.** A field of a Studio table or a datatable can be marked
  `sensitive: true` (a switch in the table editor, `sensitive` in `app_upsert_table`). Its values are stored as an
  envelope (0056) under the table's scope key: a Studio app `a`, a person's data `ud`, or an organisation's content
  `o`.
- **Exact filters keep working through a blind index.** A sibling column `__bi_<fieldId>` holds an HMAC-SHA384 of the
  normalised value (NFC, trimmed, lower case) under an index key of the scope. `eq`, `neq`, `in`, `notIn`, `isNull`
  and `isNotNull` use it. Sorting, grouping, aggregates, ranges, text search, comparison with another column and
  computed fields that read the field are refused with a message that says why. The sibling column is named after the
  field's id, so a rename does not touch it.
- **The query compiler never holds a key.** It binds a placeholder where a sealed value or an index belongs; the
  engine wrapper replaces it under the scope's key before the statement runs and opens sealed values in the result. A
  placeholder that reaches a database driver any other way refuses to be serialised, so no path can write the value in
  clear by skipping the wrapper.
- **Switching converts the rows already there,** in batches, in the background. What is left is read from the rows
  themselves (on: a value without an index; off: an index still set), and each row is written compare-and-set, so a
  restart, a second replica or a live write in between does no harm. The save that switched the field starts the run
  in the saver's session (on zero-knowledge without escrow the only way in); the editor's status request starts it
  again for what is left. Background work gets the key through escrow or stops with `scope_automations_off`.
- **The knowledge base stays searchable, so it stays plaintext to the server**: chunks, full-text index and
  embeddings. The UI says so. An organisation setting, "do not index encrypted sources" (off on Managed, on on
  zero-knowledge), keeps meetings and notebooks out of new ingests; documents already in a base stay.

## Consequences

- A table owner decides what is sensitive and sees what that costs: the refused operators are named in the editor
  and in the error.
- An automation that reads a sensitive column at night works on the managed tier, and on zero-knowledge only when
  "allow automations" is on for that scope.
- Equal values have equal index entries inside one scope, so the index shows which rows share a value; it does not
  show the value. Per-scope index keys keep that from linking rows across scopes.
