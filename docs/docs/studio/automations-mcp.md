---
title: Building automations from your editor (MCP)
---

# Building automations from your editor (MCP)

Bee Flow can expose the **automation builder toolset over MCP**, so a coding agent
in your editor — Claude Code in VS Code, or any other MCP client — creates and
edits real automations in a running Bee Flow instance.

This is the sibling of [Building apps from your editor](apps-mcp.md), and it
exists because of a similar dead end. An automation could be talked into existence
through the in-product builder agent, or drawn by hand on the canvas. Neither is
reachable from outside the browser, so the only option left for an external
agent was to write definition JSON straight into the row — bypassing the
builder's binding fixups and learning the contract by trial and error. Over MCP
the edit goes through the *same tools the product uses*, and the validator
answers in the same words.

It is off by default and has to be switched on deliberately.

## Turning it on

As a platform administrator, open **Admin → Server → MCP access**, enable
**Build automations** and save. This applies to every organisation.
Check existing tokens before enabling access, including legacy tokens.
Turning access off blocks new requests and keeps tokens intact.

For installations managed through the environment, `AUTOMATION_MCP_ENABLED=1`
enables this endpoint. A saved dashboard value takes precedence. Reset it
to use the installation setting again.

Then create a token for the user whose automations you want to edit. In Bee Flow
open **Settings → Account → Sign-in and security → Advanced → MCP tokens**, give the token a name, tick the `automations`
server (and a level: *read* lists and inspects, *write* builds), and optionally
restrict it to specific tools, to a list of IP ranges, or give it an expiry. The
token is shown **once**; revoke it from the same list. Several named tokens can
exist side by side, so each editor or CI job gets its own and can be revoked on
its own.

Select **Edit permissions** beside a named token to change its servers, access
levels, tools or IP restrictions. Sign in again if prompted. Changes apply to
every client using this token on its next request. The secret and expiry stay
the same. To prevent access altogether, switch the token off or revoke it.

The older single token from `scripts/mint-mcp-token.js --email you@example.com`
still works (it is what the mobile app and the Nextcloud assistant use). It has
full access to the three surfaces and is labelled *legacy* in the list. An
organisation can [refuse legacy tokens altogether](#organisation-policy).

## Wiring up Claude Code

```bash
claude mcp add --transport http beeflow-automations \
  http://localhost:3101/mcp/automations \
  --header "Authorization: Bearer bfmcp.…"
```

Any MCP client that speaks streamable HTTP works the same way; the endpoint is a
single `POST` with JSON-RPC and does not open an SSE stream.

## What the agent gets

The same tools the in-product builder agent uses — `builder_propose_trigger`,
`builder_add_action`, `builder_add_ai_step`, `builder_add_condition`,
`builder_add_switch`, `builder_add_set`, `builder_add_http_request`,
`builder_add_generate_document`, `builder_add_slide`, `builder_add_presentation`, `builder_update_step`,
`builder_wire_error_branch`, `builder_request_dry_run`,
`builder_finalize` and the rest — plus three entry points:

| Tool | Purpose |
| --- | --- |
| `automations_get_guide` | The trigger catalog, the step vocabulary with every field, the binding kinds and the restricted expression grammar. Call it once at the start of a session. |
| `automations_list` | The automations this token's user owns. |
| `automations_create` | A new, empty draft automation. |

### Inspect saved code and bindings

Use `automations_get_definition` with `automationId` to read the saved graph, including
triggers, steps, edges, layers, input bindings and JavaScript. For one step or trigger,
`builder_get_step` takes the same ID plus `stepId` and an optional `layerKey`. It returns
the node together with its incoming and outgoing edges. Both tools require ownership
and current organisation access. A read-level automations token is sufficient.

The response includes the saved `revision`. For a large response, concatenate the
`chunk` strings in order and parse the combined JSON. Repeat the original call with
`offset` set to `nextOffset` and the same `revision` until `nextOffset` is null.
If the revision changes, start again at offset zero. Captured test data and pinned
outputs are omitted. Recognised secrets are masked. Preserve those fields when
editing by sending only the changes you intend to make.

### Check a connection and inspect its output

Call `integrations_get_status` on the **integrations** endpoint (`/mcp`) with
`{"provider":"nmbrs"}`, or omit the provider to check all supported integrations.
The tool works before connection and requires read access to that endpoint.
Each entry in `integrations` reports whether the app is enabled and available
to the token and lists missing requirements. Enabled apps also report their
mode, configuration, connection and reauthorization state. These are local
checks. For SOAP, connected means the three required settings are present.
A successful provider request is the way to verify remote access. The status tool
and Nmbrs tools advertise an MCP `outputSchema`. Successful responses include
`structuredContent` alongside the text representation.

On the **automations** endpoint, `builder_inspect_tool` shows input fields, the
expected output shape and iterable fields for every Nmbrs tool in your catalog
before its first run. Inspect one tool at a time for a synthetic sample.
For example, `nmbrs_list_company_wage_components` requires a REST connection,
`companyId`, `year` and `period` (1–13). Select `fixed`, `variable` or `all`
(default) with `kind`. Each result row includes its kind.

### Read all pages in one action

For a tool that advertises pagination in `builder_inspect_tool`, set
`pagination` to `"all"` on the action. Keep `limit` in the input bindings
to control the page size. For example, these arguments add an action that
collects employees.

```json
{
  "automationId": "example-automation",
  "tool": "nmbrs_list_employees",
  "pagination": "all",
  "inputs": {
    "companyId": { "kind": "literal", "value": "example-company" },
    "limit": { "kind": "literal", "value": 100 }
  }
}
```

The runner starts at zero and follows contiguous pages. Bind the combined
`output.items` list downstream. A missing, repeated or inconsistent page,
a skipped record, or an exceeded limit fails the step. The collection limit
defaults to 10,000 rows (`AUTOMATION_COLLECTION_MAX_ITEMS`) and the combined
pages have a 16 MiB size limit. The Nmbrs REST page budget still applies.
Leave `askOnce` and `offset` unset. To return to single-page reads, patch the
step with `{"pagination":null}`. Existing steps and direct MCP calls keep their
usual paging behaviour.

### Folders

Automations can be filed in folders, and folders can hold subfolders. Four tools manage them:

| Tool | Purpose |
| --- | --- |
| `automations_folder_list` | Every folder of the organisation with its `parentId`, path, depth and how many of your automations sit directly in it. |
| `automations_folder_create` | A folder, or a subfolder with `parentId`. Names are unique within one parent. |
| `automations_folder_move` | Move a folder, with everything in it, under another folder or to the top level (`parentId` null). Never into itself or one of its own subfolders, and not deeper than the depth limit. |
| `automations_move_to_folder` | File up to 20 of your automations in a folder, or take them out (`folderId` null). Each automation is answered on its own. |

Only the owner of an automation can move it, and only into a folder of its own organisation. The
write tools need a token with the write level for automations; a read-only token sees `automations_folder_list` only.
Nothing here deletes a folder. The depth limit is `AUTOMATION_FOLDER_MAX_DEPTH` (default 8, 0 = unlimited);
the folder tools share a per-person budget of `AUTOMATION_MCP_FOLDER_WRITES_PER_MINUTE` changes a minute (default 120, 0 = unlimited).

`builder_add_ai_step` and `builder_update_step` also take the reliability settings of an AI
step (`temperature`, `enumFrom`, `checks`, `fallback`, `askOnce`) and `forEach.concurrency`;
see [Reliable AI steps](ai-steps.md). The guide carries a section with the same examples.

Every `builder_*` tool takes an `automationId`. Each call is independent and
re-reads the automation from the database, so nothing is held in a server-side
session that could expire mid-build, and a browser tab open on the same automation
cannot silently lose work.

A save that lands on a definition which is not yet valid comes back with
`validationErrors` attached rather than silently succeeding — a draft is allowed
to be incomplete, but a caller that cannot see the errors keeps building on top
of them.

### What is deliberately not exposed

Three builder tools are not advertised, because their other half lives in the
in-product SSE route and there is no turn here to implement it against:

- `builder_set_plan` — drives a per-turn to-do list streamed to the canvas.
- `builder_generate_layer` / `builder_generate_layers` — spawn the thinking-model
  flowlet sub-agent. Build the layer directly with `builder_create_layer` and the
  scoped graph tools instead.

## Finalise is not activate

`builder_finalize` takes an automation out of draft. It does **not** switch it on.
Activate the automation in Bee Flow yourself. To let a client start an active
automation, select **May start automation runs** on its named token. If the
token only has read access, confirm that it may also write. If you limit the
tools, include `automations_run`. Save the permissions. A run can send mail
and change data in connected systems.

## Access control

Four independent gates, all of which must pass:

1. The platform administrator has enabled this server under **MCP access**.
2. A valid bearer token (`bfmcp_…`, or a legacy `bfmcp.…`) — resolves to exactly one
   active Bee Flow user, carries the `automations` server in its scope, and comes
   from an address its own IP list and the organisation policy allow. Read-level
   tokens only ever see and call read-only tools.
3. The `automations` beta feature for that user, re-checked on every call so
   withdrawn access stops an already-connected client. This is the same
   predicate that guards every authenticated `/api/automation` route, so an org
   can never build over MCP what it cannot build in the product.
4. Ownership of the target automation — a shared or published automation is not
   editable here, because publishing shares the *run*, not the source.

A token grants exactly what that user could do in the automation builder UI: no
more, and never another user's automations.

## Organisation policy

Org admins set one policy for every MCP endpoint under **Organisation → Security →
MCP access**: switch MCP off for the whole organisation, allow it only from given
IP ranges (IPv4 and IPv6), limit it to certain roles or named users, and refuse
legacy tokens. The strictest rule wins: a request must pass the organisation's IP
list and the token's own. A refused request gets a generic "unauthorised" or
"forbidden" answer that does not say which rule failed; the reason is in the
server log, with the token id and never the token. Suspended accounts lose MCP
access at once, and each token is limited to 120 requests per minute and each user to 300 across all
their tokens (a batch counts one per message, and a batch holds at most 20). Creating and
revoking tokens and changing the policy are written to the audit log.

:::warning IP allow-lists need the proxy in front
The client address comes from the reverse proxy's `X-Forwarded-For`, peeled off
`TRUST_PROXY_HOPS` (default 1) hops deep. Point MCP clients at the public URL that goes
through the proxy (the standard image proxies `/mcp` for you), and make sure the server
port itself (3101 / 3001) is not reachable from outside. A client that can talk to the
server port directly can claim any address in that header. Behind a second proxy
(a load balancer in front of the proxy, say) set `TRUST_PROXY_HOPS` accordingly, and
check the "your address" shown on the MCP access page before you save an IP list: it
must be your real address, not the proxy's.
:::
