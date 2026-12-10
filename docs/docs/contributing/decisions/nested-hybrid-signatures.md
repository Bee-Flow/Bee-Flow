---
title: "0054: Licences, module grants and module packages carry a second, post-quantum signature inside the RS256 token they already were"
description: Why a licence stays an RS256 JWS that older installations still verify, how the ML-DSA-87 signature nested in its payload is made and checked, and what a token without one means before and after the transition window.
---

# 0054: A second, post-quantum signature inside the token

**Status:** accepted, in effect. Extends [0008](./licence-verification.md) (keys are verified here and issued
elsewhere). **Code:** `server/license/pqs.mts` (the format and the arithmetic), `server/license/pqsPolicy.mts`
(what a missing or wrong second signature means), `server/license/verify.js` (licences),
`server/modules/packageVerify.js` (module packages), `server/core/entitlements/entitlements.js` (module grants),
`hub-module-sdk/` (`sign.mjs --pq-key`); the licence server signs with the same contract.
**Enforced by:** `server/license/pqs.test.js` with `server/license/pqs.vectors.json` (the vectors the licence server
tests against too), `server/license/verify.pqs.test.js` (both good; a wrong second signature refused also inside
the window; a missing one accepted and counted while the window is open and refused after it; what was accepted
before stays accepted), `server/modules/packageVerify.test.js`, `hub-module-sdk/test/signContract.test.mjs`.

## Context

A licence, a module grant and a module package are RS256 tokens signed by the licence server. A forged one would
unlock features or install code, and a signature has to hold for as long as the token is accepted. RSA is among the
schemes expected to fall to a future quantum computer, and the guidance Bee Flow follows asks for ML-DSA-87.
Installations already running verify RS256 tokens and will not all upgrade on the same day: a new token has to
keep verifying there.

## Decision

- **Nested, not replaced.** A token stays a compact RS256 JWS. Its payload carries one more claim,
  `pqs: { v: 1, alg: 'ML-DSA-87', kid, sig }`, and the RS256 signature covers the payload including that claim. An
  older installation ignores the claim and verifies the token as before.
- **What the second signature covers.** ML-DSA-87 (FIPS 204, pure mode, empty context) over
  `"bf-pqs-v1." + H + "." + base64url(canonicalJson(payload without pqs))`, where `H` is the header segment exactly
  as it stands in the token. The canonical JSON makes the signed bytes independent of key order; the header binds
  the algorithm and the RS256 key id. The kid of an ML-DSA-87 key is the first 16 hex characters of the sha256 of its
  SPKI DER.
- **A new verifier checks both.** Both signatures verify against trusted keys (0059), or the token is refused. A
  package's header must also say `RS256`.
- **What a missing second signature means.** A `pqs` claim that is there and wrong is refused, always. No claim, or
  one under a key nobody holds:
  - something new (an activation, an install, a grant that just arrived) is accepted while the transition window is
    open (0055), counted as `missing_pqs`, and refused with `pqs_required` after it;
  - something this installation already accepted (a module pinned by its sha256, a grant kept from an earlier
    install) stays accepted, and is counted.
- **Stored licences are not checked again.** A licence is verified when it is activated and when the licence server
  hands out a renewed one; both count as new.
- **One contract on both sides.** The licence server and this repository test against the same vectors, and the
  module SDK signs packages with both keys.

## Consequences

- A token is about 6 KB larger (an ML-DSA-87 signature is 4,627 bytes before base64url). The licence server's
  install-access tokens travel in an `Authorization` header, where a hybrid token would pass common 8 KB header
  limits; they stay RS256 only, and what they give access to (a package, a grant) carries both signatures.
- Every module package that was signed before has to be signed again with both keys before the window closes, or a
  new install of it is refused; installed copies keep working.
- The RS256 key moves to 3072 bits with the next production key; the format does not change.
