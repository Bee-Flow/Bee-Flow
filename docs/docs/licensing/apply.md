---
title: Applying a licence key
---

# Applying a licence key

After purchase, you receive a JWT in your inbox. To apply it:

## Before you paste a key: the public key {#public-key}

A licence key is a signed JWT, and the server accepts it only when the
signature verifies against Bee Flow's licence **public keys**. Those keys are
built into the server image, so there is nothing to set before you paste a
key. A key carries two signatures (`RS256` and the post-quantum `ML-DSA-87`),
and the image holds a public key for each.

One setting is optional:

| Variable | What it is |
|---|---|
| `LICENSE_JWKS_URL` | Bee Flow's key set (`https://license.beeflow.nl/v1/jwks.json`). It must be an `https://` URL. With it the server follows a key rotation without a new image: it takes a key from the set only when the keys built into the image signed that set. The self-host Compose file (`docker-compose.from-registry.yml`, what `./selfhost.sh` runs) passes it through to the server; with another Compose file, add it to the server's `environment:` list yourself. |

`LICENSE_PUBLIC_KEY` and `LICENSE_PUBLIC_KEY_FILE` name a public key for
development (a server run from a checkout, not with `NODE_ENV=production`). A
release image ignores them whatever `NODE_ENV` says, and says so once in its
log; see
[Licence trust keys](../self-hosting/env.md#licence-trust-keys).

An admin blob (`beeflow-admin-v1.…`, see below) is not signed and needs no
public key.

## In the UI

1. Open Bee Flow as an organisation admin.
2. Go to **Admin → Organisation → Licence & usage**.
3. Paste the JWT into the **Licence key** field and click **Apply**.

The server verifies the signature against the public key configured above and updates the active tier immediately. Premium features become available without a restart.

![Applying a licence key](../img/screenshots/admin/license-apply/)

## Server-wide application

A super-admin can apply **one** licence that governs **every
organisation** on the server instead of activating the same key per-org.

1. Sign in as a super-admin.
2. Open **Admin → Licence & features → Server licence**.
3. Paste the JWT (or `beeflow-admin-v1.…` admin blob) and confirm.

An admin blob (`beeflow-admin-v1.…`) carries no signature, so only a
super-admin can activate one. Pasted by anyone else, in
**Admin → Organisation → Licence & usage** for example, it is refused
with a `403` (`admin_blob_super_admin_only`).

While a server-wide licence is active:

- Every organisation and consumer on the install resolves to the
  server-wide tier — **per-organisation licences are ignored**.
- Per-organisation activation in **Admin → Organisation → Licence & usage**
  is replaced with a read-only banner ("Tier is managed server-wide").
- Deactivating the server-wide licence from the same admin panel
  restores per-organisation licences immediately (per-org rows are
  preserved in the database, not deleted).

**Restrictions:**

- Super-admin only — org admins receive `super_admin_required`.
- Community-tier licences are rejected (`community_server_license_pointless`)
  since Community is the default floor for every install.

A server-wide licence overrides **every** organisation's tier at once, so
on a genuinely multi-tenant install apply it deliberately.

API reference. The login hands out no token: the calls carry the session
cookie of a signed-in super-admin (see [Authentication](../api/auth.md)).

```bash
# Sign in once and keep the session cookie
curl -c cookies.txt -X POST https://beeflow.example.com/auth/admin-login \
  -H "Content-Type: application/json" \
  -d '{ "username": "admin@example.com", "password": "..." }'

# Apply
curl -b cookies.txt -X POST https://beeflow.example.com/api/license/activate \
  -H "Content-Type: application/json" \
  -d '{ "token": "eyJhbG...", "scope": "server" }'

# Remove
curl -b cookies.txt -X DELETE 'https://beeflow.example.com/api/license/deactivate?scope=server'
```

## There is no environment variable for the key itself

A licence key is applied in the app (or through `POST /api/license/activate`
above) and stored in the database. No environment variable carries the key:
earlier versions of this page named `BEEFLOW_LICENSE_KEY`, which the server
has never read. The only licence settings in `.env` are the public key above
and the optional refresh settings in
[Connecting to the license server](./server-deploy.md).

## Verifying the active tier

`GET /api/license/status`, as a signed-in user, returns the tier the caller
resolves to:

```json
{
  "tier": "enterprise",
  "source": "license_key",
  "scope": "server",
  "license": {
    "id": "…",
    "tier": "enterprise",
    "issuer": "license.beeflow.nl",
    "issuedAt": "2026-05-09T00:00:00.000Z",
    "expiresAt": "2027-05-09T00:00:00.000Z",
    "billingInterval": "yearly",
    "lastRefreshAt": null,
    "refreshStatus": null,
    "revokedAt": null,
    "scope": "server",
    "metadata": {}
  },
  "subscription": null,
  "features": ["chat_basic", "automations", "voice_chat", "meeting_notes", "…"],
  "limits": {
    "max_users": -1,
    "max_agents": -1,
    "max_messages_per_month": -1,
    "max_kb_sources": -1
  },
  "serverOverride": true,
  "serverLicense": { "…": "…" }
}
```

`-1` means unlimited. `license.lastRefreshAt` is set when the server re-checks
the key with the licence server, which it does only when `LICENSE_REFRESH_URL`
is set.

## JWT structure

The licence is a standard JWT signed with Bee Flow's RSA private key
(`RS256`); a key with any other `alg` is refused. Header / claims:

```json
{
  "alg": "RS256",
  "typ": "JWT",
  "kid": "…"
}
.
{
  "iss": "license.beeflow.nl",
  "sub": "org_abc",
  "license_id": "…",
  "tier": "enterprise",
  "iat": 1715212800,
  "exp": 1746748800
}
```

`iss`, `tier`, `license_id` and `exp` are required. A key for the `full` tier
must come from the issuer `license.beeflow.nl/internal`.

Verification logic lives in [`server/license/verify.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/license/verify.js).

## Rotating

Paste a new key at any time — it overwrites the old one. Two situations:

- **Renewal** — same tier, new `exp`. Replace and you're done.
- **Upgrade** to a higher tier — premium features that were 403 immediately become reachable. Routes that were UI-hidden appear in the nav.

## Removing

Clear the field and click **Apply**. The org reverts to the Community tier. Premium features become unavailable but **all data is preserved**: what you built with them stays in the database, and the guardrail audit log keeps its existing rows.

Re-applying a valid key restores everything.

## Troubleshooting

Activation answers `400` with the reason in `code`:

| Code (starts with) | Cause | Fix |
|-------|-------|-----|
| `no_public_key_configured` | The server's image holds no licence public key ([above](#public-key)). | Update to a current release image. A build of your own needs the key files in `server/license/trust/`. |
| `invalid_signature` | The key was altered, or it was signed with a key this server does not trust. | Paste the key exactly as you received it. After a key rotation: update the image, or set `LICENSE_JWKS_URL`. |
| `pqs_required` | The key has no second signature, and the transition window in which such keys were still accepted has closed. | Ask for a newly issued key at [tomkooy@beeflow.nl](mailto:tomkooy@beeflow.nl). |
| `pqs_bad_signature`, `pqs_malformed`, `pqs_bad_version`, `pqs_bad_alg` | The key's second (post-quantum) signature is wrong or malformed. | Paste the key exactly as you received it. |
| `token_expired` | `exp` is in the past. | Renew at [https://beeflow.nl/pricing](https://beeflow.nl/pricing) or contact [tomkooy@beeflow.nl](mailto:tomkooy@beeflow.nl). |
| `unexpected_alg` | The key is not signed with `RS256`. | Use the key Bee Flow issued. |
| `untrusted_issuer` | The key's `iss` is not Bee Flow's licence server. | Use the key Bee Flow issued. |

After activation:

| What you see | Cause | Fix |
|-------|-------|-----|
| The tier falls back to Community and the licence shows as revoked | The licence server marked your key as revoked. | Contact [tomkooy@beeflow.nl](mailto:tomkooy@beeflow.nl). |
| A monthly licence expires although `exp` is in the future | `LICENSE_REFRESH_URL` is set and has been unreachable for longer than the grace window (`LICENSE_GRACE_WINDOW_SECONDS`, 10 days by default). | Let the server reach the licence host, or leave `LICENSE_REFRESH_URL` unset. |

## Air-gapped deployments

The refresh check is opt-in: with `LICENSE_REFRESH_URL` unset, which is the
default, the server never contacts the licence server and the licence is valid
offline through `exp`. The public keys are in the image, so verification needs
no network either; leave `LICENSE_JWKS_URL` unset, since it cannot be reached.
To rotate, ship a new JWT.
