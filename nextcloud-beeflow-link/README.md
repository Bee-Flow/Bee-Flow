# Bee Flow Workspace

Open [Bee Flow Workspace](http://localhost:8081/apps/beeflow_link/) from the Nextcloud app menu. You can also bookmark the [full page](http://localhost:8081/apps/beeflow_link/?full=1) or [Projects](http://localhost:8081/apps/beeflow_link/?path=/app/projects). This local preview targets Nextcloud 35.

The native Nextcloud app (`beeflow_link`) contains a PHP sign-in endpoint and a small Vue and TypeScript launcher. It opens the original Bee Flow React interface on a separate local origin. The companion service uses the original connector to sign and forward requests. The launcher works alongside the existing Bee Flow app without registering an ExApp or depending on AppAPI.

## Build the package

Run `npm ci` and `npm run package` with Node.js 24. The tarball and its SHA-256 checksum appear under `release/`. Only the launcher, its build output, documentation and license notices belong in the Nextcloud package. The separate Bee Flow workspace and server are required.

## Configure the launcher

Extract `release/beeflow_link-0.3.2.tar.gz` into the Nextcloud custom apps directory and ensure the web server can read it. Use an existing pilot group whose members already have access to Bee Flow. Run these commands from the Nextcloud server directory as its web server user. The launcher refuses pairing when enabled globally. The personal panel choice does not restrict the separate app entry.

```sh
php occ app:enable --groups=pilot beeflow_link
php occ config:app:set beeflow_link origin --value=http://127.0.0.1:5187/
php occ config:app:set beeflow_link embed --type=boolean --value=true
php occ beeflow_link:pair
```

Pairing prints a public verification key. Store that one line in `issuer.pub` on the local workspace host. The private signing key stays in Nextcloud. Running the pairing command again for the same destination returns the existing public key. If you change the destination, confirm the new address before pairing and update the workspace's public key.

Configure the [companion service](../nextcloud-workspace) from the same checkout. Its browser origin, organisation and Nextcloud instance must match the pairing. Keep the classic connector running.

## Sign-in and permissions

The paired workspace requests a single-use challenge. Nextcloud verifies the signed-in user and the request token, then signs the challenge with the user ID, display name, email, Nextcloud admin group membership, issuer, destination and a 30-second validity period. The session endpoint ignores browser-supplied identity and role data.

The workspace verifies this proof and holds a short-lived session in memory. Visible tabs renew through Nextcloud. If the signed-in user changes, the workspace closes the previous session. Bee Flow enforces organization membership, account linking and roles. Opening the workspace may provision an account and consume a seat. The existing connector policy for provisioning Nextcloud administrators still applies. A missing email address or an account awaiting approval may require action before the chat can open.

Signing out of the workspace leaves Nextcloud signed in. To sign out of both, also sign out of Nextcloud. The session in a previously open tab expires within 90 seconds unless Nextcloud authorizes renewal.

## Scope

The loopback configuration supports the Nextcloud origins `http://localhost:8081` and `http://127.0.0.1:8081` and runs at `http://127.0.0.1:5187` on the browser's own computer. This setup is for local use only. The launcher also accepts a separate HTTPS origin with an optional port and trailing slash. Paths, credentials, query strings and fragments are rejected. Only pair a destination you trust.

For a separate service that handles its own sign-in, leave embedding disabled. This disables the sign-in endpoint and presents a new-tab link. The paired local preview needs embedding enabled.

The original launcher code and artwork are licensed under MIT. The separate Bee Flow interface and connector retain their own licenses and notices.

### Local comparison

Open the existing Bee Flow app or choose **Bee Flow Workspace** in the Nextcloud menu. Both use the same local Bee Flow organisation. Changes to shared data can appear in both. The new launcher uses a signed Nextcloud session and a separate local workspace service. The old connector continues to handle server integrations, including Talk, event delivery, task providers and published Studio menu entries. Keep it enabled.

Under **Administration settings → Additional settings → Bee Flow Workspace**, check the paired address and opt in to showing **Open in Bee Flow Workspace**. This action is off by default. Select up to 20 files to create a draft with internal links. The user must still send it.

With the native-compatible OneSpace extension installed, use **Personal settings → Additional settings → Bee Flow Workspace** to try the native side panel. Save, then reload OneSpace. Clear the same checkbox to return to the existing connector. The two app menu entries remain available in either mode.

If you already disabled the launcher, restore an individual panel with `php occ user:setting USER_ID beeflow_link transport classic --update-only` and reload OneSpace. This recovery step works without the launcher.
