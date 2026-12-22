---
title: MCP library
---

# MCP library

Connect a service to Bee Flow so people can use it in chat. For example, a colleague can ask for a diagram of a support process. The service supplies the action that draws the diagram. An [MCP App](https://modelcontextprotocol.io/extensions/apps/overview) can also display an interactive view alongside the answer.

## Where to start

| Your role | Where to go | What you can do |
| --- | --- | --- |
| Team member | **Settings → Connections** | See what your organisation offers, connect your account and try an example. |
| Organisation administrator | **Admin → Organisation → MCP → MCP servers** | Pick a service, check the actions it offers and choose who can use them. |
| Server administrator | **Admin → Server → MCP servers** or the **Server-wide** tab | Set the installation policy and manage services available across organisations. |

The organisation library requires the Enterprise feature `mcp_marketplace`. If you want an external AI client to access Bee Flow data, use the separate **MCP client access** settings.

## Connect a service for your team

1. **Find a service.** Search by name or purpose, or choose **Help me choose a service** and describe your goal. Use **Without a key** for a quick trial, **Sign in with an account** for personal sign-in or **MCP Apps** for interactive views.
2. **Connect.** Read what the service does and check its address. Sign in, enter a key in the dedicated field or continue without one, as shown below. Choose **Check connection**. Bee Flow contacts the provider and asks which actions and views it offers. The check runs no actions.
3. **Choose actions.** Start small. Bee Flow preselects only actions the provider explicitly marks as read-only and does not flag as destructive. The provider supplies these hints. Read the descriptions and review permissions before relying on them. Bulk choices apply to the visible results when you use a filter.
4. **Choose access.** Start with a test group. If you have no groups, check that access for everyone is appropriate before installing. Review the summary and choose **Install**. If the list changed during setup, check the connection again.
5. **Try the service.** Ask someone in the group to open **Settings → Connections**, finish connecting if needed, and try a harmless request in a chat that has the service enabled. An agent with a restricted set of actions still needs the relevant action.

### Pick the right account

| Connection | What to do |
| --- | --- |
| Without a key | Check the provider's limits and data policy. Information needed for an action goes to that provider. |
| Personal sign-in | Open the provider's page, choose the correct account or workspace and review the permissions. Return to Bee Flow. Each person signs in separately. |
| Everyone uses their own key | Create a separate key with the minimum permissions required. Installation saves your key for your own use. Each member adds their own under **Settings → Connections**. |
| One key for everyone | Use a restricted service account only when the team should share its permissions, spending limits and audit identity. Everyone with access can act through that account. |

Use the provider's link beside the key field to create or renew a key. Never send a password, key or sign-in code in a chat or help question. If you disconnect an account, you can also revoke access in the provider's account settings.

### Ask for help during setup

Open **AI help** on the step where you need help. Try “I want a flowchart in chat” or “Which permissions do I need?” You can also leave the question blank for help with the current step. The guide suggests actions and services. You make each change yourself.

- Local instructions remain available when AI is unavailable. AI advice uses the organisation's configured fast model and its privacy controls. The guide receives the question, setup stage, catalogue information and, where relevant, action counts or a general error category. The setup form keeps credentials, custom addresses, group names and the provider's raw error separate.
- On a catalogue service you can opt in to a current documentation search. This requires web search to be configured and allowed for your account. The search uses the service name, documentation site and setup topic. Your free-text question stays out of that query. The guide uses matching excerpts from approved documentation and shows the links it found.
- Always check the provider's instructions and consent screen, especially for permission to change or delete data.

## Try an interactive view

For a first trial, filter by **MCP Apps** and **Without a key**. Pick **draw.io**, check the connection, select **Show a diagram** (`create_diagram`) and give your test group access. An organisation administrator can turn on **Allow rich visuals in chat** under **Admin → Organisation → Conversations**. This option starts off and affects the entire organisation, including other rich visuals.

Try the following in a chat with the service enabled.

> Use draw.io to show a flowchart with three steps. Receive a request, review it and send a reply.

| Label | What it tells you |
| --- | --- |
| Verified | A public check found an action and retrieved its linked MCP App view in the expected format. |
| Provider | The provider documents support. Availability may depend on the version, account, plan or host. |
| Views only | The service listed a view without a visible action pointing to it. |
| Detected | The connection check found a link to a view on this action. The content is fetched only when the action is used in a supported chat. |
| No label | Support is unknown or the check found no matching action. |

Open the label in the catalogue for the source. When checking an actual connection, filter its actions by **MCP Apps**. Support can differ between two addresses from the same provider. A view can also depend on external data, sign-in or features unavailable in this chat. The ordinary text response remains available if a view cannot load. When an app asks to open a link or send a chat message, Bee Flow shows the address or message first. Review it before choosing **Open link** or **Send**. Choose **Cancel** to decline.

If the chat says the app needs network access or the secure frame could not load, ask the installation administrator to check `SANDBOX_ORIGIN`. When Bee Flow is embedded in Nextcloud or OneSpace, add its exact trusted browser origin to `SANDBOX_FRAME_ANCESTORS`. [Sandbox configuration](../self-hosting/env.md#http-listener-and-public-urls)

## Change or remove access

Open the installed service to change actions or groups, pause it, replace a shared key, switch to personal keys, or remove it. **Check for new actions** refreshes the available actions. New and changed actions stay off until reviewed. If no approved actions remain, the connection is deactivated. Removing a service deletes the saved connections for it, including members' keys.

Under **From your server administrator**, choose who can use a server-wide service in your organisation. Your plan can limit the services available. Organisation-installed services are for chats and agents. Unattended automations cannot invoke them.

## Server administration

### Installation policy

| Policy | Organisation administrators may install |
| --- | --- |
| Switched off | No services. Existing installations are retained and stop running. |
| **Official servers only** (default) | Hosted services at the exact reviewed addresses in the library. |
| Official servers and approved hosts | The above and public servers on approved hosts, such as `mcp.example.com` or `*.example.com`. |
| Any public server | Public HTTPS servers. Internal networks remain blocked. |

The policy is stored in `mcp_org_policy`. Bee Flow rechecks it for each invocation. Existing addresses with a different path, port or query may be blocked after an update. Check **Blocked by policy** and replace obsolete addresses with the current official entry. Custom addresses must omit credentials, query parameters and fragments. Use a provider's final public HTTPS address. Redirects are refused.

Under **Installed for every organisation → Install a server**, a server administrator can install a curated service, search the [MCP registry](https://registry.modelcontextprotocol.io), or configure a command or address. Only server administrators can install local processes. Review the publisher, package version, file permissions and network access. Local processes inherit a minimal environment and the operating system permissions of the service. On plans with an explicit integration list, add `mcp:<serverId>` before granting access. Organisation installations use `custom:<uuid>`.

### Personal sign-in

Set `PUBLIC_BASE_URL` (or `SERVER_PUBLIC_URL`) to the publicly reachable HTTPS origin of Bee Flow, without a path. Use the standard HTTPS port for maximum compatibility. Allow the provider to read `/api/mcp-library/oauth/:catalogId/client.json` anonymously. Keep the two return routes under `/api/mcp-library/org/oauth/` and `/api/mcp-library/me/oauth/` behind normal Bee Flow session checks. Preserve the same public origin through the reverse proxy. Avoid logging sign-in query strings.

Personal sign-in is available for Amplitude (EU and US), Canva, ClickUp, DeepL, Klaviyo, Lucid, monday.com and Notion. A provider may require prior administrator approval. Check the region and workspace before authorising. Each attempt expires after ten minutes. Retry from the same signed-in browser if the request expires or another attempt replaces it.

### Security and compatibility

- Organisation connections use [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) with protocol negotiation. The server verifies the public network address, pins the destination and bounds connection time, pagination and response sizes.
- Provider sign-in uses [MCP authorisation](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) with reviewed issuer and endpoint metadata, public client metadata, PKCE S256, state and a resource indicator. Only the server exchanges the code. Stored grants are encrypted, tied to the owner, organisation and service, and renewed when supported.
- Each call checks organisation boundaries, active status, entitlements and allowed actions. Credentials are encrypted. Newly saved keys are bound to the exact endpoint. Changes to installations are recorded in the access audit log.
- The [MCP Apps host](https://github.com/modelcontextprotocol/ext-apps) isolates each view. App-only actions stay out of the model's list. The frame cannot call additional tools. The default frame has no network access. A separate `SANDBOX_ORIGIN` is required for supported declared external origins. The combined view, input and result limit is 2,000,000 bytes.

See the [MCP library API reference](../api/reference/api-mcp-library.md) for all routes and request schemas. For an installation, send the `review` value returned by `POST /api/mcp-library/org/probe` with the selected action names to `POST /api/mcp-library/org/servers`. Repeat the check if the server responds with `review_changed`.
