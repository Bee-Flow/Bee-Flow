---
title: "0051: Cowork receipts and packages are signed from a keyring: ECDSA P-384 and ML-DSA-87 together, the Ed25519 key verify-only, and a chain changes keys only where the new key names the old one"
description: Why new Cowork run receipts and Cowork packages carry two signatures, a classical P-384 one and a post-quantum ML-DSA-87 one, why the Ed25519 key that signed them before stays in the keyring for checking only, how a chain may move from one key to the next (and gets a checkpoint when it has no run to do it), and how an exported chain is checked without Bee Flow.
---

# 0051: Cowork receipts and packages are signed from a keyring

**Status:** accepted, in effect. **Supersedes:** the key part of [0041](./cowork-run-receipts.md)
(one Ed25519 key per installation); what 0041 says about what a receipt holds, the chain per item and
issuing apart from closing still holds. **Code:** `server/core/cowork/receipts/receiptKey.mts` (the
keyring, signing and checking one receipt), `issueReceipts.mts` (`prevKeyId` at a key switch),
`verifyReceipts.mts` (the key rules of a chain), `server/stores/coworkReceipts.mts` (`alg`,
`pq_signature`), `server/usecases/coworkReceipts.mts` (the export and `VERIFY_GUIDE`),
`server/routes/coworkReceiptRoutes.js` (`GET /api/cowork/receipts/key`),
`server/core/cowork/receipts/keyCheckpoint.mts` (the checkpoint of a chain still on Ed25519, started from
`server/boot/startupJobs.js`), `server/usecases/coworkPackages.mts` (packages, decision record 0046).
**Enforced by:** `server/core/cowork/receipts/receiptKeyring.pg.test.js` (an Ed25519 chain from before
the keyring still verifies; a mixed chain verifies and its first hybrid receipt names the Ed25519 key;
an unnamed or wrongly named switch, a key outside the keyring, a move back to Ed25519 and a hybrid
receipt missing either signature are bad signatures; the export verifies on its own),
`server/stores/coworkReceipts.pg.test.js` (the columns and the Ed25519 backfill),
`server/boot/bootMigrations.test.js` (the columns are in the store's `runDdl` ladder),
`server/core/cowork/receipts/keyCheckpoint.pg.test.js` (a chain last signed with Ed25519 gets one hybrid
checkpoint that names the Ed25519 key and verifies; a second pass, a hybrid chain and an unsigned chain get
nothing; no signing key, no checkpoint), `server/usecases/coworkTemplates.test.js` (a package carries both
signatures and is refused when either is missing, swapped or relabelled; a package signed with Ed25519 before
still reads, and says "signed here" when the keyring holds that key).

## Context

0041 signed every receipt with one Ed25519 key. A receipt is evidence that is meant to hold for
years, and the 25519 family is among the classical schemes now suspected; the guidance Bee Flow
follows asks for P-384 at least and ML-DSA-87 as the target. Receipts already issued cannot be signed
again without making their history say something new, and one installation's chains are years long.

## Decision

- **A keyring, not a key.** `receiptKeyring()` holds the signing key and every key a receipt of this
  installation may carry, each with its `alg`, `keyId` and `status` (`active` or `verify-only`).
  Private halves are secrets in the config store, sealed under `MASTER_ENCRYPTION_KEY` as before.
- **Hybrid signatures for new receipts.** The signing key is a pair: ECDSA P-384 with SHA-384, and
  ML-DSA-87 (`node:crypto`, Node 24). Both sign the same message,
  `"bf-cowork-receipt-v2\n" + keyId + "\n" + hash`, so a signature cannot be moved to another key. The
  classical half is stored in `signature` (DER, base64url), the post-quantum half in `pq_signature`,
  and `alg` says `ECDSA-P384-SHA384+ML-DSA-87`. A receipt holds only when both do. The key id is the
  first 16 hex characters of the sha384 of both public keys (SPKI, P-384 first).
- **Ed25519 is verify-only.** The old key stays in the keyring so the chains it signed keep verifying;
  the keyring never signs with it and never makes one. Rows signed before the `alg` column get
  `alg = 'Ed25519'` in a one-time step of the store's ladder.
- **Packages are signed with the same key.** A Cowork package (0046) carries
  `signature: { algorithm: "ECDSA-P384-SHA384+ML-DSA-87", keyId, publicKeyPem, pqPublicKeyPem, value, pqValue }`:
  ECDSA P-384 with SHA-384 (DER) in `value` and ML-DSA-87 in `pqValue`, both base64url, both over
  `"bf-cowork-package-v2\n" + keyId + "\n"` followed by the package content as canonical JSON. The key id is
  checked against both public keys, and the package holds only when both signatures do. A package signed
  before this with `algorithm: "Ed25519"` (over the canonical content alone) is still read and checked
  that way; nothing signs one any more. "Signed here" means the key is any key of this installation's
  keyring, the verify-only Ed25519 key included.
- **A checkpoint where no run switches the key.** An item that has not run since the keyring would keep
  a chain last signed with Ed25519. Once after each start, every chain whose last signed receipt is Ed25519
  gets one receipt signed with the hybrid key that records only the switch:
  payload `{ v: 1, kind: "key_checkpoint", itemId, at, prevKeyId }`, stored under the run id
  `key-checkpoint:<keyId>:<itemId>` (there is no run). It is a key switch like any other, so the rule below
  needs nothing new; it is appended under the item's chain lock and only while the last signed receipt is
  still Ed25519, so two replicas, or a run's receipt in the same moment, add no second one. Without a
  signing key nothing is appended and the next start tries again.
- **A key switch is named in the chain.** The first receipt a new key signs in a chain carries
  `prevKeyId`, the key of the chain's last signed receipt, inside its payload and so under its hash and
  both signatures. The verdict accepts a change of key only there: signed by the new key, naming the
  key before it, never back to a key the chain left, and never onto an Ed25519 key. A receipt signed by
  another key without that, or naming a switch that did not happen, is a `signature` problem; the
  verdict's kinds stay the four of 0041.
- **Every key is public, and the export checks itself.** `GET /api/cowork/receipts/key` returns
  `{ key, keys, verification }`: the signing key, every key with its status and public halves, and the
  steps below. The chain view (`GET /api/cowork/:id/receipts`, the "Export receipts" download) adds to
  each receipt its `payloadHash`, `prevHash`, `hash`, `keyId`, `alg`, `signature` and `pqSignature`,
  and carries `keys` and `verification`, so the file alone is enough.

### Checking an exported chain

1. Take the receipts in `seq` order, starting at 1, none missing.
2. `payloadHash` is the hex sha256 of the payload as canonical JSON: object keys sorted by code point
   at every level, no whitespace.
3. `hash` is the hex sha256 of the text `prevHash + payloadHash`; `prevHash` is empty for the first
   receipt and the previous receipt's `hash` after it.
4. Find the key whose `keyId` the receipt names. A receipt without a signature is acceptable only
   before the chain's first signed one.
5. `Ed25519`: `signature` is an Ed25519 signature over the text of `hash`, under `publicKeyPem`.
6. `ECDSA-P384-SHA384+ML-DSA-87`: the message is `"bf-cowork-receipt-v2\n" + keyId + "\n" + hash`.
   `signature` is ECDSA P-384 with SHA-384 under `publicKeyPem`, DER-encoded; `pqSignature` is
   ML-DSA-87 (FIPS 204), empty context, under `pqPublicKeyPem`. Both are base64url; both must hold.
7. Where the key changes, the receipt must name the earlier key in `payload.prevKeyId`, as above.

## Consequences

- A chain's Ed25519 history is protected by the hybrid key from its first hybrid receipt on: that
  receipt's hash covers every hash before it. With the checkpoint, that is every chain after the first
  start of this version (with a master key), whether its item has run since or not.
- A chain may hold a receipt that is not a run (`kind: "key_checkpoint"`). The chain view and the export
  list it with that kind; the chain check treats it as any other receipt.
- The rule "only where the new key names the old one" stops a key from taking over a chain unnoticed;
  it does not make a key trustworthy. Which keys belong to this installation is what the keyring says,
  and an outside checker takes the keys from the installation, not from the file it is checking.
- What 0041 said about the master key still holds: whoever holds the database and the master key can
  sign too.
- A hybrid receipt is about 6 KB of signatures more than an Ed25519 one.
- A later rotation is one more key in the keyring; the chain rule already covers it.
