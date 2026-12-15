// @typecheck
/**
 * Automations as an MCP server — build Bee Flow automations from an external editor.
 *
 * The sibling of routes/mcpStudio.js. `routes/mcpServer.js` exposes the
 * caller's INTEGRATION tools (mail, calendar, automations) so an assistant can act
 * on their behalf; mcpStudio.js exposes the App Studio BUILDER toolset. This is
 * the third surface: the AUTOMATION builder toolset, so a coding agent — Claude
 * Code in VS Code — authors and edits real automations in a running instance.
 *
 * What it replaces: an automation was previously either talked into existence
 * through the in-product builder agent, or drawn by hand on the canvas. Neither
 * is reachable from outside the browser, so the only remaining option for an
 * agent was to write definition JSON straight into the row — bypassing the
 * builder's binding fixups and learning the contract by trial and error. Over
 * MCP the edit goes through the SAME tools the product uses, and the validator
 * answers in the same words.
 *
 * ── Gate ────────────────────────────────────────────────────────────────────
 * Off unless AUTOMATION_MCP_ENABLED=1. index.js only requires and mounts this
 * file when automation/mcpBuilder.isEnabled() says so, so on a default install
 * the path does not exist and the module is never even loaded. Three more gates
 * sit behind it, and all four must pass:
 *
 *   1. AUTOMATION_MCP_ENABLED=1                      (operator, this file)
 *   2. a valid `bfmcp.…` bearer token                (per user, mcpServer.js)
 *   3. the `automations` beta feature for that user  (entitlements)
 *   4. the automation is owned by that user             (per automation, mcpBuilder.js)
 *
 * Gate 3 is deliberately the SAME predicate that guards every authenticated
 * /api/automation route (`requireBetaFeature('automations')` in
 * routes/automation.js). App Studio's twin checks a licence CAPABILITY because
 * that is what guards its REST routes; copying the mechanism rather than the
 * name would have let an org build automations over MCP that it cannot build in
 * the product.
 *
 * ── Token ───────────────────────────────────────────────────────────────────
 * Deliberately the SAME token as /mcp and /mcp/studio
 * (`bfmcp.<base64url(userId)>.<64 hex>`, minted by routes/mcpServerTokens.js or
 * server/scripts/mint-mcp-token.js). A third token type would mean a third
 * secret to rotate and a third way to get revocation wrong, for no gain: every
 * endpoint already grants exactly what that one user can do, and the surfaces
 * are separated by their env flags and entitlement checks, not by the
 * credential.
 *
 * ── Wiring it up ────────────────────────────────────────────────────────────
 *   claude mcp add --transport http beeflow-automations \
 *     http://localhost:3001/mcp/automations \
 *     --header "Authorization: Bearer bfmcp.…"
 *
 * The protocol is hand-rolled JSON-RPC for the same reason mcpServer.js gives:
 * the SDK is ESM-only and its transport wants to own the response, while this
 * has to live inside the existing Express app.
 */

const express = require('express');
const mcpBuilder = require('../automation/mcpBuilder');
const { canBuildAutomations } = require('../automation/builderAccess');
const runtimeTools = new Set([
    'automations_list',
    ...require('../automation/mcpRunReadTools').RUN_READ_TOOL_NAMES,
    ...require('../automation/mcpRunNow').RUN_NOW_TOOL_NAMES,
]);
// No validate() middleware here, for the reason routes/mcpServer.js gives:
// the envelope is JSON-RPC's, and so is every refusal. classifyRpc and
// parseToolCall are those refusals, shared by all three MCP surfaces.
const { PROTOCOL_VERSION, classifyRpc, parseToolCall, INVALID_REQUEST } = require('./mcpServer');
// Imported as authenticateMcp...: the access-registry sweep recognises a handler
// that authenticates by the name of its check, and this IS the credential gate.
const { gateRequest: authenticateMcpRequest, rpcDenied } = require('../auth/mcpAccess/gate');
const { batchTooLarge, rpcBatchTooLarge } = require('../auth/mcpAccess/batch');
const { scopeAllowsTool, filterToolsByScope } = require('../auth/mcpAccess/scopes');
const log = require('../telemetry/log');

const router = express.Router();

/**
 * Sent to the client on initialize. MCP clients put this in the model's
 * context, so it is the one place to say the things a caller cannot infer from
 * tool schemas: read the guide first, every builder_* call needs an
 * automationId, and nothing runs until a human activates it.
 */
const INSTRUCTIONS = [
    'Bee Flow Automations. These tools author real automations in this Bee Flow instance — every call reads and writes the live database, there is no staging copy.',
    '',
    'Start of session: call automations_get_guide once. It returns the trigger catalog, the step vocabulary with every field, the binding kinds (literal/ref/template/expr) and the restricted expression grammar. The builder_* tool descriptions teach the CALL PROTOCOL only; step types and binding shapes come from the guide, and anything invented without it gets rejected by the validator.',
    '',
    'Then: automations_list to find an automation, or automations_create to make one. Every builder_* tool takes the automationId — each call is independent and re-reads the automation from the database.',
    '',
    'Build order that works: builder_propose_trigger (how it starts) → the builder_add_* tools in execution order, each with afterStepId so the edges wire themselves → branch with builder_add_condition / builder_add_switch → builder_wire_error_branch where a failure needs its own path. Verify with builder_request_dry_run and fix every finding before builder_finalize.',
    '',
    'A finalised automation is still INACTIVE. Activation is a human decision made in the product — these tools cannot switch an automation on, and that is deliberate: an automation sends real mail and writes to real systems.',
    '',
    'automations_run starts a real run of an automation a person has ALREADY activated (the token needs the run permission). It never activates or edits anything and refuses an inactive automation: build, verify with the dry run, ask the person to activate, and only then run it. Follow the returned runId with automations_get_run_steps.',
    '',
    'Tool results carry `_fixHint` when a call was rejected, and `validationErrors` when a save landed but the definition is not yet valid. Both are worth reading: they are how this API teaches its own shape.',
].join('\n');

// ── JSON-RPC ────────────────────────────────────────────────────────────────

function rpcResult(id, result) {
    return { jsonrpc: '2.0', id, result };
}

/**
 * @param {string | number | null | undefined} id
 * @param {number} code
 * @param {string} message
 */
function rpcError(id, code, message) {
    return { jsonrpc: '2.0', id, error: { code, message } };
}

/**
 * Automations are a beta feature (`requireBetaFeature('automations')` guards every
 * authenticated /api/automation route). Checked per call rather than per
 * connection: a long-lived MCP client would otherwise keep building after the
 * org's access was withdrawn.
 * @param {string} userId
 */
async function assertEntitled(userId) {
    const { userHasBetaFeature } = require('../core/entitlements/betaFeatures');
    let ok = false;
    try {
        ok = await userHasBetaFeature(userId, 'automations');
    } catch (e) {
        // Fail CLOSED. An entitlement lookup that errors is not permission.
        log.warn(`[automations-mcp] entitlement check failed for user=${userId}: ${/** @type {Error} */ (e).message}`);
        return false;
    }
    // Without this line the symptom is an empty tool list and no explanation
    // anywhere — the client shows a server with nothing on it and the operator
    // has no way to tell "not enabled" from "misconfigured".
    if (!ok) log.warn(`[automations-mcp] 'automations' beta feature denied for user=${userId} — advertising no tools`);
    return ok;
}

/**
 * @param {{ token?: { id?: string|null, name?: string, legacy?: boolean, scopes?: object } }|null} [access]  what the access gate
 *        resolved for this request. Its token's scopes narrow tools/list and
 *        are re-checked on tools/call. Absent (unit tests calling this
 *        directly) = no narrowing.
 * @param {{ entitled?: (userId: string) => Promise<boolean>, canBuild?: (userId: string) => Promise<boolean> }} [deps]  test
 *        seam for the entitlement check, which needs the database.
 */
async function handleRpc(message, userId, access = null, deps = {}) {
    const scopes = access?.token?.scopes || null;
    const entitled = deps.entitled || assertEntitled;
    const canBuild = async () => {
        try {
            return await (deps.canBuild || canBuildAutomations)(userId);
        } catch (err) {
            log.warn('[automations-mcp] authorisation lookup failed', err);
            return false;
        }
    };
    const call = classifyRpc(message);
    if (call.kind === 'invalid') return rpcError(call.id, -32600, INVALID_REQUEST);
    if (call.kind !== 'request') return null; // notifications and client responses get no answer
    const { id, method, params } = call;

    switch (method) {
        case 'initialize':
            return rpcResult(id, {
                protocolVersion: PROTOCOL_VERSION,
                capabilities: { tools: { listChanged: false } },
                serverInfo: { name: 'bee-flow-automations', version: '1.0.0' },
                instructions: INSTRUCTIONS,
            });

        case 'ping':
            return rpcResult(id, {});

        case 'notifications/initialized':
            return null; // notification — no response

        case 'tools/list': {
            if (!await entitled(userId)) {
                // An empty list rather than an error: a client that cannot use
                // the tools should show none, not fail to connect.
                return rpcResult(id, { tools: [] });
            }
            const tools = mcpBuilder.buildToolList();
            const listed = await canBuild() ? tools : tools.filter(t => runtimeTools.has(t.name));
            return rpcResult(id, { tools: scopes ? filterToolsByScope(scopes, 'automations', listed) : listed });
        }

        case 'tools/call': {
            const toolCall = parseToolCall(params);
            if (toolCall.error) return rpcError(id, -32602, toolCall.error);
            const { name, args } = toolCall;

            // The token's own scope, on top of the account's entitlement below.
            if (scopes) {
                const tool = mcpBuilder.buildToolList().find((t) => t.name === name);
                if (!scopeAllowsTool(scopes, 'automations', name, { readOnly: tool?.annotations?.readOnlyHint === true })) {
                    return rpcResult(id, {
                        content: [{ type: 'text', text: `Tool "${name}" is not available to this token.` }],
                        isError: true,
                    });
                }
            }

            if (!await entitled(userId)) {
                return rpcResult(id, {
                    content: [{ type: 'text', text: 'Automations are not available on this account (the "automations" feature is not enabled for it).' }],
                    isError: true,
                });
            }

            // A client may still have the tool list from before a role change.
            if (!runtimeTools.has(name) && !await canBuild()) {
                return rpcResult(id, {
                    content: [{ type: 'text', text: 'You need the Use Automations permission to build workflows.' }],
                    isError: true,
                });
            }
            try {
                const { result, text } = await mcpBuilder.callTool(name, args, { userId, tokenId: access?.token?.id || null });
                const isError = !!(result && typeof result === 'object' && result.error);
                return rpcResult(id, {
                    content: [{ type: 'text', text: text ?? JSON.stringify(result ?? null) }],
                    isError,
                });
            } catch (err) {
                // callTool is contracted not to throw; this is belt-and-braces,
                // and it still comes back as a tool error the agent can read
                // rather than a transport failure it cannot.
                log.error('[automations-mcp] tool error:', /** @type {Error} */ (err).message);
                return rpcResult(id, {
                    content: [{ type: 'text', text: `Tool execution failed: ${/** @type {Error} */ (err).message}` }],
                    isError: true,
                });
            }
        }

        default:
            return rpcError(id, -32601, `Method not found: ${method}`);
    }
}

// Streamable HTTP: one POST carrying a JSON-RPC message or a batch. The limit
// matches /mcp/studio's: a single builder_add_steps call can carry a whole
// branch's worth of nodes, each with prompts and output schemas.
router.post('/', express.json({ limit: '8mb' }), async (req, res) => {
    const access = await authenticateMcpRequest(req, 'automations');
    if (!access.ok) return rpcDenied(res, access.status, null, access.retryAfter);
    const userId = access.user.id;

    if (batchTooLarge(req.body)) return rpcBatchTooLarge(res);
    const body = req.body;
    const messages = Array.isArray(body) ? body : [body];
    const responses = [];
    for (const message of messages) {
        try {
            const out = await handleRpc(message, userId, access);
            if (out) responses.push(out);
        } catch (err) {
            log.error('[automations-mcp] handler error:', /** @type {Error} */ (err).message);
            // Only a request is answered — not even an error goes back to a notification.
            if (classifyRpc(message).kind === 'request') responses.push(rpcError(message.id, -32603, 'Internal error'));
        }
    }
    if (!responses.length) return res.status(202).end();
    return res.json(Array.isArray(body) ? responses : responses[0]);
});

// Same honest answer as /mcp: no SSE stream is opened, so say so instead of
// leaving a probing client hanging.
router.get('/', async (req, res) => {
    const access = await authenticateMcpRequest(req, 'automations');
    if (!access.ok) return rpcDenied(res, access.status, null, access.retryAfter);
    return res.status(405).json(rpcError(null, -32000, 'This MCP endpoint is POST-only; it does not open an SSE stream.'));
});

// assertEntitled is the same entitlement test, for routes/mcpTokens.js: a token
// may not carry the automations server for a user this check would refuse.
module.exports = Object.assign(router, { handleRpc, INSTRUCTIONS, assertEntitled });
