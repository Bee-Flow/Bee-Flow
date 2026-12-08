---
title: Connecting to the License Server
description: The settings a Bee Flow server uses to talk to Bee Flow's licence server.
---

# Connecting to the license server

Licence keys are signed JWTs minted by Bee Flow's license server: a separate,
private service that Bee Flow B.V. runs at `license.beeflow.nl`. Its source is
not part of this repository and customers never run it. The Bee Flow server in
this repository only **verifies** keys, and, when configured, asks the license
server to issue, refresh or revoke them over HTTPS.

This page covers that product side: the environment variables on the Bee Flow
server that point at the license server. To activate a key, a self-hosted
install needs none of them: the public keys a key is verified against are
built into the server image (see
[Applying a licence key](./apply.md#public-key)). All of them are optional.

## Environment variables

| Variable | Default | What it does |
|---|---|---|
| `LICENSE_JWKS_URL` | _(empty)_ | The key set of the license server (`/v1/jwks.json`). With it the server reads the signed key set next to that address (`/v1/jwks.sig`) and takes a key from it only when the keys built into the image signed the set, with both signatures. That is what makes a key rotation possible without a release. Unset, the built-in keys are used alone. It must be an `https://` URL: a release image refuses to start with a plain-http one. |
| `LICENSE_PUBLIC_KEY` / `LICENSE_PUBLIC_KEY_FILE` | _(empty)_ | Development only: an `RS256` public key to verify against (an inline PEM, or a path to one). Unset, a development server looks for `server/license/bundled-public-key.pem`, a file that is not in the repository or in a release image. A release image ignores these settings and that file, whatever `NODE_ENV` says (as does any server with `NODE_ENV=production`), and trusts only the keys in `server/license/trust/` of its image; see [Licence trust keys](../self-hosting/env.md#licence-trust-keys). |
| `MODULES_PUBLIC_KEY` / `MODULES_PUBLIC_KEY_FILE` | _(empty)_ | Development only: a separate `RS256` key for the signature of Hub modules (`.bfmod`), an inline PEM or a path to one, to test packages you sign yourself. Set on a development server, it is the only `RS256` key a module is verified against. A release image ignores both settings with one warning in its log, and verifies module packages against the keys built into it (`server/license/trust/`) and the key set those keys signed. Unset, modules verify against the licence keys above. The second, post-quantum signature of a module is checked against the licence keys either way. |
| `LICENSE_REFRESH_URL` | _(empty, refresh is opt-in)_ | Where keys are re-checked for revocation, periodically. Unset means no pings at all; the JWT signature and `exp` stay authoritative either way. |
| `LICENSE_ISSUE_URL` | `https://license.beeflow.nl/v1/issue` | Where the Stripe webhook asks for a key after a paid checkout. Only used by an install that sells subscriptions itself (Bee Flow's cloud). |
| `LICENSE_ISSUE_API_KEY` | _(empty)_ | The shared secret for `LICENSE_ISSUE_URL`; it must match an API key configured on the license server. |
| `BEEFLOW_HUB_URL` | `https://hub.beeflow.nl` | The module hub behind **Admin → Modules → Marketplace**. HTTPS is required in production. |

A server that issues keys itself, as Bee Flow's cloud does, sets:

```env
LICENSE_JWKS_URL=https://license.beeflow.nl/v1/jwks.json
LICENSE_ISSUE_URL=https://license.beeflow.nl/v1/issue
LICENSE_ISSUE_API_KEY=<the API key configured on the license server>
LICENSE_REFRESH_URL=https://license.beeflow.nl/v1/refresh
```

Restart the server after a change. Without `LICENSE_ISSUE_URL` reachable, a
paid checkout still records the subscription and the tier still resolves
through the subscription fallback; the customer only lacks a portable licence
key until one is issued.

## Checking the connection

1. `curl -fsS https://license.beeflow.nl/v1/health` returns `{"ok":true}`.
2. After a test checkout (a test card, then a refund), a `license_keys` row
   exists in the Bee Flow database and `GET /api/license/status` returns
   `source: 'license_key'`.
3. With `LICENSE_REFRESH_URL` set, a key revoked on the license server reports
   tier `community` after the next refresh tick.
