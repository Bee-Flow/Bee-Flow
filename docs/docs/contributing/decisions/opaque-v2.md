---
title: "0053: Passwords and encryption PINs move to OPAQUE at the next sign-in; the server never sees either, and the old material is kept only through the transition window"
description: Why every password and PIN account moves to OPAQUE v2, how an account moves without its owner noticing, where the server's OPAQUE setup lives, what the first OPAQUE version answers now, and when the password-wrapped material is wiped.
---

# 0053: Passwords and encryption PINs move to OPAQUE v2

**Status:** accepted, in effect. **Code:** `server/auth/opaqueRoutes.js` (the v2 routes under `/auth/opaque/v2`,
410 on the first version's paths), `server/auth/opaqueAccount.mts` (which accounts are on OPAQUE, the retention of
the legacy material, the move offer), `server/auth/opaqueServerSetup.mts` (the server setup),
`server/auth/opaqueLegacyWipe.mts` (the daily wipe), `server/auth/login/finalizeLogin.js` (the move offered at a
legacy sign-in), `server/shared/opaqueKeys/` (the one wrap format of the data key, mirrored to the web app and the
phone), `agent-hub/src/lib/opaque*`, `mobile/src/core/crypto/opaque/`.
**Enforced by:** `server/journeys/opaque.journey.test.js` (a legacy sign-in moves the account and the same data
key comes back over OPAQUE; the old route works through the retention and then gives the generic 401; the wipe;
an unknown name answers like a real one, also after a restart; a PIN is set up, unlocked and recovered; the first
version answers 410), `server/auth/opaqueServerSetup.test.js`, `server/auth/opaqueCredentialGuards.test.js`,
`server/auth/login/finalizeOpaqueLogin.test.js`, `agent-hub/src/lib/opaqueKeys.vectors.test.ts`,
`mobile/src/core/crypto/opaqueKeys/opaqueKeys.vectors.test.ts`, `mobile/src/core/crypto/opaque/opaque.interop.test.ts`,
`server/auth/loginPaths.inventory.json` (every sign-in path and where its second factor runs).

## Context

A password account sent its password to the server, which hashed it and opened the account's data key with it.
An encryption PIN did the same for single-sign-on accounts. The first OPAQUE version existed for PIN accounts but
no account used it, its server setup could be made per process, and it echoed the OPAQUE session key in an answer.
For a zero-knowledge product the server should not learn the secret that opens a person's key at all.

## Decision

- **OPAQUE v2 for passwords and PINs.** Sign-in, registration and PIN set-up, unlock and change run the OPAQUE
  protocol (`@serenity-kit/opaque`) under `/auth/opaque/v2`, every route behind the transport seal (0052). The
  OPAQUE identifier is always the user id (`<id>:pin` for the PIN), never a name or an e-mail address.
- **The data key travels inside the protocol.** The client wraps the data key under a key from the OPAQUE export
  key (one format, `shared/opaqueKeys`, the same bytes on every client). At a sign-in or an unlock the client hands
  the data key to its session inside the sealed finish request, under one more AES layer keyed by the OPAQUE session
  key and bound to that sign-in. The session key itself is never sent back.
- **Moving without anyone noticing.** An account on the old form signs in the old way once more; the answer offers
  the move, and the client registers OPAQUE in the same session with the password the person just typed, wrapping
  the same data key. The account gets `kdfMode = 'opaque_v2'` and `legacyRetiredAt`. A move that fails leaves the
  account as it was; it is offered again next time.
- **The legacy material is kept for the transition window only.** The password hash and the password-wrapped data
  key stay `CRYPTO_FALLBACK_DAYS` after `legacyRetiredAt` (decision record 0055), so a client that cannot do OPAQUE
  yet still signs in. Then the daily wipe clears them; a password change clears them at once. For a moved account
  past its retention, the old route answers the same generic 401 as a wrong password, without checking anything.
  The recovery wrap is not legacy material: a recovery key keeps working.
- **One server setup per installation.** `OPAQUE_SERVER_SETUP` when an operator sets it; otherwise a setup stored
  once, sealed, in the config store and shared by every replica. Never one per process: a setup that changes on a
  restart turns every OPAQUE account into one that cannot sign in. An unknown name gets an answer derived from the
  setup, so it looks like a real account's.
- **The first version is retired.** Its paths answer 410 `opaque_v1_retired` and touch nothing; an older phone falls
  back to the password and PIN routes it already knows.
- **Recent proof without the password.** A recent OPAQUE exchange counts as the recent proof that a step-up or a
  credential change asks for (`auth/recentAuth.js`), so the server never needs the password again to confirm it is
  the person. A replaced credential ends the account's other sessions, as a password change does.

## Consequences

- A sign-in is two round trips instead of one, and every client carries the OPAQUE library.
- A password reset gives an OPAQUE account the same outcome as a legacy one: on Managed the new password opens the
  same data key; on zero-knowledge the key is new, and the answer says so
  (`server/auth/login/passwordResetRoutes.key.pg.test.js`).
- Until the window closes, an account that moved can still be signed into with its old password from an old client.
  That is the fallback by design; each such sign-in is counted (`legacy_password_login`), and each move is an
  audit event (`crypto_migrated`).
- Losing the stored server setup (a new database without the old config row and without `OPAQUE_SERVER_SETUP`)
  means every OPAQUE account has to reset. The setup belongs in the same backup as the database.
