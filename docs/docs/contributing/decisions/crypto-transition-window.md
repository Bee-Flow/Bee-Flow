---
title: "0055: One transition window per installation decides how long older cryptographic forms are still accepted; every fallback asks it, and every use of one is counted"
description: Why the move to new cryptographic forms has one window instead of a date per feature, how long it lasts and where its start is kept, what is counted while it is open, and what the administrators are told.
---

# 0055: One transition window for older cryptographic forms

**Status:** accepted, in effect. **Code:** `server/security/cryptoTransition.mts` (the state, the stores and the
timers), `server/security/cryptoTransitionCounters.mts` (the counter arithmetic),
`server/security/cryptoTransitionNotices.mts` (the notices' moments and text), `server/boot/startupCryptoTransition.js`
(the boot phase), `server/security/conversionProgress.mts` (the rows the conversion jobs still have to do).
**Enforced by:** `server/security/cryptoTransition.test.js` (the start is written once; the window on an injected
clock, before and after its end and with `0`; counters across replicas; the notices), the tests of every fallback,
which take the window from `server/testUtils/cryptoTransitionWindow.js`.

## Context

This round introduces new forms next to old ones in many places at once: sealed requests (0052), OPAQUE sign-in
(0053), a second licence signature (0054), envelopes with a key id (0056). Each old form has to keep working until
every client and every stored value has moved, and has to stop working after that, or the old form becomes the way
around the new one. A date per feature would give an operator a dozen deadlines and no single answer to "are we
done?".

## Decision

- **One window per installation.** It starts at the first boot of the version that brought the new forms. The start
  is written once to the config store (`crypto_transition_started_at`) and never overwritten, so a restart, an
  upgrade or a second replica reads the same date.
- **Its length is a setting.** `CRYPTO_FALLBACK_DAYS`, default 60; `0` means the window never closes (for an
  installation that cannot update its clients in time).
- **One question.** Every fallback asks `isFallbackOpen(now)`: an unsealed request, a legacy password sign-in, the
  retention of legacy key material, a licence or package without its second signature, a Redis connection without
  certificate checks, the old search key. While the start is not known yet (before boot read it, or in a script),
  the window counts as open: nothing is refused on a date nobody has read.
- **Every use of an older form is counted.** `noteLegacyUse(kind, detail)` adds to a counter in memory and never
  throws or waits; the counters are added to the stored ones at most once a minute with an atomic add, so replicas
  do not overwrite each other. The details are route ids, client names and versions and module ids, never a person
  or a value.
- **The administrators are told, three times.** When the window starts, 14 days before it ends and when it has
  ended, every organisation's administrators get a notice (`compliance/adminNotices.js`) with fixed sentences,
  dates and totals: older clients still calling, accounts not moved yet, modules and licences without the second
  signature, rows the conversion jobs still have to do.

## Consequences

- An installation that never restarts after the update still has a start: the first boot of the new version wrote it.
- Clients that are not updated within the window stop signing in. The counters and the notices are how an operator
  sees that coming; `CRYPTO_FALLBACK_DAYS` is how to buy time.
- A test that exercises a fallback sets the window explicitly; a forgotten window counts as open and hides nothing
  that a closed-window test would catch, so both are written.
- After the window has closed, the code of a fallback stays until a later release removes it; it is unreachable but
  still read in review.
