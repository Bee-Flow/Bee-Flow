# Bee Flow Workspace service

This pilot serves the shared Agent Hub build on a separate origin. The [Nextcloud launcher](../nextcloud-beeflow-link) contains a Vue and TypeScript shell. Chat, Studio and Admin still use the shared product interface. Only the launcher package belongs in Nextcloud. Do not copy the product tree or this service into the public connector mirror.

## Build and check

Use one checkout for the launcher, connector, Agent Hub and service. With Node 24, install the locked dependencies in each package. Run these commands from the repository root.

```sh
for pkg in nextcloud-connector agent-hub nextcloud-beeflow-link nextcloud-workspace
do
  npm ci --prefix "$pkg"
done
npm run package --prefix nextcloud-beeflow-link
cd nextcloud-workspace
npm run build
npm test
npm run test:browser
```

The browser tests require Playwright Chromium and use local fixture accounts. They exercise sign-in, permission changes, account switching, renewal, file drafts and a simulated chat route without sending any model requests. Run `bash nextcloud-beeflow-link/tests/sandbox.sh` from the repository root to test group restrictions and rollback with the local Nextcloud 35 Docker image.

## Configuration

Run one process per organisation. The service listens only on loopback. Use a dedicated hostname and a reverse proxy for HTTPS. Forward the original Host header and allow streaming. Do not share that hostname with any other app, as the worker controls its entire origin.

| Variable | Example | Purpose |
| --- | --- | --- |
| WORKSPACE_ORIGIN | https://workspace.example.org | Browser origin paired in Nextcloud |
| WORKSPACE_PORT | 5187 | Local listening port |
| NEXTCLOUD_ORIGINS | https://cloud.example.org | Comma-separated browser origins of a single Nextcloud installation |
| NEXTCLOUD_URL | https://cloud.example.org | Server callback address matching the existing connector |
| BEEFLOW_API_BASE_URL | https://api.example.org | Existing Bee Flow API |
| BEEFLOW_NC_INSTANCE_ID | existing instance identifier | Reuse the connector's instance identity when configured |
| CREDENTIALS_DIRECTORY | /run/credentials/workspace.service | Private service credential directory |

Place the paired public verification key under `issuer.pub` and the matching organisation credential under `tenant` in the protected runtime credential directory. A service manager can supply these as file credentials. Never commit credentials or include them in a browser build. Start the configured service with `npm start`. All browser origins must use HTTPS except in the loopback test environment. That environment uses http://127.0.0.1:5187 for the workspace and http://localhost:8081 for Nextcloud.

The service needs a browser that allows service workers inside the frame. If registration fails, the launcher explains how to return to the classic app before any user provisioning occurs. Signing out, a rejected renewal or session expiry closes open responses. The service does not replace the connector's background integrations. Keep the existing connector running during the pilot.
