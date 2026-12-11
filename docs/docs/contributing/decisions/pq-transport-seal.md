---
title: "0052: Requests that carry a secret are sealed to the server with a hybrid post-quantum KEM, inside TLS"
description: Why sign-in, set-up and key requests carry their body sealed with ML-KEM-1024 and P-384 together, how the answer comes back sealed to the sender alone, how the server's key pair rotates, and what an older client meets.
---

# 0052: Requests that carry a secret are sealed to the server, inside TLS

**Status:** accepted, in effect. **Code:** `server/shared/pqSeal/` (the seal itself, the client side, the
list of sealed routes; the source of the generated copies in `agent-hub/src/shared/pqSeal/` and
`mobile/src/core/crypto/pqSeal/vendor/`), `server/auth/pqSeal/middleware.mts` (`pqSeal('<route id>')` in front
of `validate()`), `server/auth/pqSeal/keyring.mts` (the server's key pairs), `server/auth/pqSeal/keyRoutes.mts`
(`GET /auth/pq/key`), `agent-hub/src/api/pqSeal.ts`, `mobile/src/core/api/pqSeal.ts`.
**Enforced by:** `server/shared/pqSeal/seal.test.mjs` and `vectors.test.mjs` with the vectors that
`agent-hub/src/api/pqSeal.vectors.test.ts` and `mobile/src/core/api/pqSeal.vectors.test.ts` reproduce byte for byte,
`server/auth/pqSeal/middleware.test.js` (refusals, the transition window, the sealed answer),
`server/auth/pqSeal/sealedRoutes.test.js` (every route in the list is mounted with its seal),
`server/auth/pqSeal/keyring.test.js` (rotation and the grace of the previous key),
`server/journeys/sealedRoutes.journey.test.js`.

## Context

A password, an encryption PIN, a recovery key and the data key of a zero-knowledge account cross the wire at
sign-in and set-up. TLS protects them in transit, but a recorded TLS session is only as safe as its key
agreement, and the classical key agreements are the part now expected to fall first. What is recorded today can
be opened later. Bee Flow does not choose the TLS of every installation (a reverse proxy, a load balancer or an
old client may negotiate a classical group), so the requests that carry a secret need protection of their own.

## Decision

- **A seal inside TLS, not instead of it.** The body of a sealed request is encrypted to the server's public key
  with the hybrid KEM `QSF(ML-KEM-1024, P-384)`: both halves have to fall before a recording opens. Two keys come
  from the shared secret with HKDF-SHA384 (salt: SHA-384 of the KEM ciphertext), one for the request and one for
  the answer, both bound to the route id. The cipher is AES-256-GCM with a 16-byte tag, with the route id and the
  key id as additional data. The plaintext holds a timestamp, and a seal older (or further ahead) than
  `PQ_SEAL_MAX_SKEW_MS` is refused.
- **The answer is sealed to the sender alone.** Every JSON answer of a sealed request, an error included, goes back
  under the answer key, which only the sender of that request can derive. An answer that is not JSON is not sealed.
- **One list of sealed routes, by id.** `server/shared/pqSeal/routes.mjs` names every sealed route: sign-in and
  set-up, password change and reset, the encryption PIN and recovery, MFA set-up and verification, security keys,
  app passwords, user creation, and every OPAQUE route. The clients seal by that list; `pqSeal()` throws at mount
  time on an id that is not in it, and a test fails on a listed route that is mounted without it.
- **The schemas stay as they are.** The middleware opens the body before `validate()`, so a handler and its zod
  schema read the same body they read before.
- **One shared implementation.** The seal is one file that runs on the server, in the browser and on the phone,
  copied by the shared-mirror generator; randomness is passed in, so fixed vectors prove all three agree.
- **The server's key pair rotates.** A keyring in the config store, sealed under the master-key chain: the current
  key (`GET /auth/pq/key`, an open route) and the one before it, which still opens requests for
  `PQ_SEAL_PREVIOUS_GRACE_HOURS` (48). The current key is replaced after `PQ_SEAL_KEY_ROTATE_DAYS` (30) when a key
  is asked for. A request sealed to a key the server no longer holds gets 409 `pq_kid_unknown`, and the client
  fetches the key again once.
- **Older clients.** An unsealed body is accepted while the crypto transition window is open (decision record
  0055), and counted per route, client and client version (`X-Beeflow-Client-Version`). After the window it gets
  426 `client_update_required`.

## Consequences

- A sealed request is about 2 KB larger (the KEM ciphertext, base64url) and costs one encapsulation on the client and one
  decapsulation on the server.
- Network tools and logs in front of the server see a sealed body. That is the point; a request log that wants the
  body of a sealed route has to be taken behind the middleware.
- Every client that signs in (the web app, the phone, the desktop client's app-password request, the installer's
  pairing request) has to seal. A client that cannot is told so in plain words once the window closes.
- The seal does not replace TLS and does not authenticate the server: TLS still does that. A forged public key on
  a broken TLS connection would get the secret either way.
