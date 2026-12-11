---
title: "0056: An encrypted value names the key it was sealed under and is bound to its place; readers choose the key from the value, never from a setting"
description: Why encrypted values carry a key id, what the additional data binds them to, how the older formats stay readable, and how large files are sealed in chunks.
---

# 0056: Encrypted values carry a key id and are bound to their place

**Status:** accepted, in effect. **Code:** `server/security/envelope.mts` (the format, `seal`, `open`, `readEither`),
`server/security/keyRing.mts` (every version of a scope's key, handed around as the active key),
`server/security/chunkedSeal.mts` (large files), `server/security/scopeSeal.mts` (seal and open under the key of a
scope, see 0057), `server/stores/lib/fieldEnvelope.js` (the JSON envelope of the older columns, now with a key id).
**Enforced by:** `server/security/envelope.test.js` (a value moved to another row, field, purpose or key id does not
open; a tag cut short is refused; the older form goes to the helper's own reader), `server/security/chunkedSeal.test.js`
(swapped or dropped chunks, a file cut at a chunk boundary), `server/stores/lib/fieldEnvelope.test.js`,
`server/stores/keyRotationEnvelopes.test.js`.

## Context

Before this round every helper (messages, documents, memory, the PII vault, configuration, the organisation vault)
had its own encrypted format, and most of them chose the key from the current setting: the encryption tier of the
organisation, the current version of a key. A change of tier or a key rotation then left the values written before
it unreadable, or needed a conversion before anything could be read. Several formats also bound a value to nothing,
so a value copied from one row to another opened there too.

## Decision

- **One format for new encrypted content.** AES-256-GCM with a random 12-byte IV and a 16-byte tag that is asked for
  and checked on both sides. Text is `e2.<kid>.<iv>.<ciphertext||tag>` (base64url parts); bytes are `BFE2`, the key
  id with its length, the IV, the ciphertext and the tag.
- **The key id is in the value.** A reader takes the key the value names. A scope key's id is
  `<type>:<id>:<version>` (0057); a key the server holds by role starts with `sys:`. Key ids never contain a dot, so
  the text form splits without ambiguity.
- **A value is bound to its place.** The additional data is `bf-env-v2|<purpose>|<kid>|<bindings>`: a stable dotted
  name of the field and the ordered identifiers that pin it (organisation, table, row, field). A separator inside a
  binding is escaped, so two different lists never give the same additional data. Changing the purpose or the
  bindings of stored data is a breaking change.
- **Older formats stay inside their helper.** `readEither` opens an envelope itself and hands every other value to
  the helper's own reader, unchanged; it never guesses at a format. A helper reports each use of the older form
  (`onLegacy`), which the transition window counts (0055). A value is rewritten in the new form when its row is written again, and in bulk by the
  conversion jobs.
- **Columns already sealed with the JSON envelope** (`fieldEnvelope`) keep that shape, because a JSONB reader branches
  on it, and gain a key id: the id is added to the envelope and to its additional data. A value without one is tried
  with every version of the key ring, the legacy version first.
- **Large files are sealed in chunks** (`BFC1`): a key per file derived from the scope key, the chunk index and a
  final flag in each chunk's additional data. A recording streams in and out, a byte range opens only the chunks it
  covers, and chunks cannot be reordered, dropped or cut off.
- **Reading is format-driven.** A value that is not an envelope is passed through as it is (or to the legacy reader),
  so rows written before a surface was sealed stay readable while the conversion runs.

## Consequences

- A tier switch or a key rotation no longer makes stored content unreadable: the old key stays in the ring for as
  long as values name it.
- Every new encrypted surface names a purpose and its bindings. Two surfaces sharing a purpose name is a review
  finding.
- The older formats keep their readers until the conversion jobs are done and the transition window is closed; only
  then can a helper's legacy branch be removed.
