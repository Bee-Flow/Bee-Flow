---
title: "0059: A release image trusts only the licence keys built into it; a key set fetched at run time counts only when pinned keys sign it"
description: Why the licence trust keys are pinned in the image instead of given by a setting, how the licence server can still rotate them, and what a development stack may still do.
---

# 0059: Licence trust keys are pinned in the image

**Status:** accepted, in effect. **Code:** `server/license/pinnedKeys.mts` (the keys the image holds, the
development settings), `server/license/trustKeys.mts` (the licence server's signed key set), `server/license/trust/`
(the public keys, SPKI PEM), the runtime stage of `server/Dockerfile` (writes `license/trust/.release-image`; the
build argument `LICENSE_TRUST_DIR`). **Enforced by:** `server/license/trustKeys.test.js` (settings ignored on a
release image; a key set without both signatures, or signed by an unpinned key, is not used; remembered keys
without a signature dropped), `server/license/verify.pqs.test.js`, `server/license/pqs.test.js`.

## Context

The verifier is in this public repository. Until now the key a licence was verified against could be given at run
time (`LICENSE_PUBLIC_KEY`, `LICENSE_PUBLIC_KEY_FILE`, a bundled file, or any key set at `LICENSE_JWKS_URL`). Anyone
who runs the image could therefore make a key pair, set its public half and sign their own licence. The signature
check was sound; the choice of what to trust was not. 0054 adds a second, post-quantum signature, which only helps if
its key cannot be swapped in the same way.

## Decision

- **On a release image the trust keys are the files in `license/trust/` and nothing else**: `rs256-<kid>.pub` and
  `ml-dsa-87-<kid>.pub`, built into the image. A release image is one whose build wrote the marker
  `license/trust/.release-image`; `NODE_ENV=production` without the marker counts as one too, so no setting turns the
  check off.
- **The run-time settings are for development.** `LICENSE_PUBLIC_KEY`, `LICENSE_PUBLIC_KEY_FILE`,
  `LICENSE_ALLOW_BUNDLED_KEY`, `LICENSE_PQ_PUBLIC_KEY`, `LICENSE_PQ_PUBLIC_KEY_FILE` and the module package keys are
  ignored on a release image, with one warning in the log.
- **Rotation goes through the licence server.** With `LICENSE_JWKS_URL` set, the server reads `jwks.sig` next to it: a
  bf-pqs-v1 token (0054) whose payload holds both published key sets. It counts only when both signatures verify
  against pinned keys. The last accepted token is kept and verified again before use. Keys remembered from an
  unsigned key set are dropped on a release image.
- **A white-label build** points `LICENSE_TRUST_DIR` at its own directory at build time. That is a property of the
  image, never of the running server.
- **Outside a release image** (a checkout, the tests) the settings and an unsigned key set still work, so a
  development stack can run against a local licence server.

## Consequences

- A self-hoster cannot make the server trust a key of their own without building their own image from source, which
  the licence of the code governs, not the verifier.
- A new signing key reaches existing installations only through a key set signed by keys they already trust, or
  through a new image. The first RSA production key has to be committed to `license/trust/` before a release image
  can verify a licence.
- An operator who set `LICENSE_PUBLIC_KEY_FILE` sees it ignored, with a warning; the release notes say so.
