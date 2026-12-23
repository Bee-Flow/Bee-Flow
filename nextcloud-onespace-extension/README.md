# Bee Flow for OneSpace

Open Bee Flow beside a Planner card, a calendar or a file in [OneSpace](https://github.com/Bee-Flow/nextcloud-onespace). Choose whether Bee Flow can read the shared page, ask before each change or act with full access. Stop sharing at any time.

This directory contains the optional **onespace_beeflow** Nextcloud app and its source under [AGPL-3.0-or-later](LICENSE). The Bee Flow service, Nextcloud connector and [editor plugins](integrations/eurooffice/) have separate installation steps.

## Install through OneSpace

You need Nextcloud 35, OneSpace with the extension manager (2.7 or later), a writable apps directory and a configured Bee Flow service available through AppAPI. Administrators can prepare the extension before the service is available.

1. Open **Administration settings → OneSpace → Extensions**.
2. Select **Install** next to **Bee Flow Assistant**. Check the version and choose the groups that should have access. To enable it more broadly, explicitly select **Everyone with access to OneSpace**.
3. Select **Install extension** and confirm your Nextcloud password if prompted. Reload any open OneSpace tabs.

OneSpace retrieves the signed ZIP directly from a dedicated [GitHub release](https://github.com/Bee-Flow/Bee-Flow/releases?q=onespace-extension-v). It verifies the signature before extraction. No Nextcloud App Store registration, token or signing certificate is used for this extension.

**Check for updates** preserves current access. **Disable** keeps the files installed. **Remove** deletes the managed extension files and leaves conversations and the service in place. If you already manage the extension manually, back up your installation and record its group restrictions before switching installers. OneSpace will leave external or locally modified files alone.

### When the panel is missing

The user needs access to OneSpace, this extension, AppAPI and the Bee Flow entry on the same Nextcloud server. Check the user's OneSpace layout preference and AppAPI menu. After changing access, reload the page. A different app with the same display name cannot supply the panel.

### Local native preview

The default panel still uses AppAPI. When Bee Flow Workspace 0.3.2 or later is installed and paired, choose **Personal settings → Additional settings → Bee Flow Workspace** and enable the OneSpace panel for your account. Reload open tabs. Clear the setting to switch back. The native panel requires the matching workspace service and adapter. It validates the user and the launcher on each exchange. If the chosen transport is unavailable, the panel stays closed. Existing AppAPI background services continue to run once.

## How it works

- The [listener](onespace_beeflow/lib/Listener/RegisterPanelListener.php) registers the panel with OneSpace's version 1 panel event. [Availability](onespace_beeflow/lib/Service/Availability.php) also protects document requests.
- The [panel](src/assistant/index.js) connects the active application to chat. Page sharing, action approval and control discovery stay in the extension. Navigation waits for the destination to settle before the next action.
- [Cowork](src/assistant/cowork.js) lets users pause recording, review the steps, remove steps and hand the result to Cowork. It uses short control labels. The handoff checks the source, window and temporary session. It does not grant access to the page.
- Document requests use the user's Nextcloud permissions. Live edits in EuroOffice need the [optional plugins](integrations/eurooffice/README.md).

## Build and test

Run from this directory on Linux with Node 22, Python 3.10 or newer, tar and Docker. Set `ONESPACE_DIR` to a OneSpace source checkout with installed dependencies and a built `onespace.tar.gz`. The TAR files are used only for local integration tests.

```sh
npm ci --ignore-scripts
npm run package
npm run test:packages
npx playwright install chromium
npm test
export ONESPACE_DIR=/path/to/nextcloud-onespace
npm run test:host
docker pull nextcloud:35.0.3-apache
npm run test:install
```

The offline tests use fixtures. The Nextcloud test uses a disposable, network-isolated container and checks access, revocation and document endpoints. Neither needs a live chat account.

## Publish an extension release

Bump the versions in package.json, package-lock.json and appinfo/info.xml together. Merge after the checks pass. Use the **OneSpace extension** workflow on `main`. Leaving the signature field empty produces a test artifact only.

1. Rebuild the exact tested commit locally and compare `onespace_beeflow.zip` byte for byte with the workflow artifact. Inspect the files before signing.
2. Sign locally with the dedicated Ed25519 key. Replace `1.2.0` with the package version.

```sh
node scripts/signature.mjs sign 1.2.0 < /secure/path/onespace-extension.key
node scripts/signature.mjs verify 1.2.0
```

3. Run **OneSpace extension** again from the same commit on `main`. Supply the single line from `onespace_beeflow.zip.sig`. Only the detached signature goes to GitHub. Keep the private key offline.
4. The workflow rebuilds, runs the checks and verifies that the signature matches the tested ZIP, app ID and version. It publishes the ZIP, SHA-256 checksum and signature under `onespace-extension-v1.2.0`. This leaves the latest Bee Flow product release in place. Existing tags and releases cannot be replaced.

The verification key is pinned in the OneSpace host and in `scripts/signature.mjs`. Coordinate key rotation with the host maintainers before signing a release with a replacement key.

### Return to the classic connection

Before disabling Workspace, clear the personal setting. If Workspace is already disabled, an administrator can restore a user's classic panel outside the launcher with `php occ user:setting USER_ID beeflow_link transport classic --update-only`. Reload OneSpace and choose sharing again. The panel never silently switches providers. Keep AppAPI and the original connector enabled.
