/**
 * Custom MCP client — runtime for org-scoped kind='mcp_remote' custom
 * integrations (vendor-hosted HTTP MCP servers, specVersion 1).
 *
 * Mirrors server/core/mcpManager.js (SDK, 5-minute
 * idle connection pool, text-content extraction) but is HTTP-ONLY: this
 * module must NEVER load StdioClientTransport or spawn processes — org
 * admins supply remote URLs, never commands.
 *
 * Security spine:
 *   - ssrfGuard.assertPublicHttpsTarget(mcp.url) before every connect, and
 *     a custom `fetch` (ssrfGuard.safeFetch: per-request resolving check +
 *     pinned dispatcher + redirect:'error') handed to the transport. The
 *     custom fetch covers discovery, legacy event streams and tool calls.
 *   - '{{credential.*}}' renders exclusively into the one auth header
 *     derived from mcp.valueTemplate (validator bans it everywhere else).
 *   - Credentials resolve through integrationConnectionStore under provider
 *     'custom:<integrationId>', org-pinned and origin-bound.
 *   - Tool results and thrown errors are scrubbed of credential values
 *     (literal + base64/base64url + urlencoded forms) via the canonical
 *     scrubber in customIntegrationRunner.
 */
// @typecheck
const ssrfGuard = require('./ssrfGuard');
const { pinnedFetch, catalogHeaders, HTTP_OPTIONS, CONNECT_MS, offersAppResources } = require('./mcpTransport.mts');
const { toolUiOf, modelVisibleTool, mcpAppFromCall } = require('../conversation/mcpAppHost.mts');
const { resolveCredential } = require('./mcpLibrary/credentials');
const { scrubSecrets, connectionError, capResultChars, extractTextContent, MAX_RESULT_CHARS } = require('../mcpResult.mts');
const log = require('../../telemetry/log');
const { bestEffort } = require('../../utils/bestEffort');

const IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes, same as mcpManager
const MAX_TOOLS = 100;
const MAX_TOOL_SCHEMA_CHARS = 32768;

const CREDENTIAL_REF_RE = /\{\{credential\.([A-Za-z0-9_]+)\}\}/g;

const TOOL_NAME = /^[a-zA-Z0-9._-]{1,128}$/;

// ── Pure helpers (exported for unit tests) ──────────────────────────

/** Pool key shape: `<integrationId>:<userId>`. */
function poolKeyFor(integrationId, userId) {
    return `${integrationId}:${userId}`;
}

/**
 * Render mcp.valueTemplate, substituting {{credential.<key>}} from the
 * decrypted secret object. Throws (key name only — never the value) when a
 * referenced credential is absent.
 */
function renderValueTemplate(template, secretObject) {
    const secrets = (secretObject && typeof secretObject === 'object') ? secretObject : {};
    return String(template || '').replace(CREDENTIAL_REF_RE, (_, key) => {
        const v = secrets[key];
        if (v === undefined || v === null || v === '') {
            throw new Error(`Connection is missing credential "${key}". Reconnect the integration.`);
        }
        return String(v);
    });
}

/**
 * Auth header map for the transport requestInit.
 *   - authStyle 'bearer' → Authorization; 'header' → mcp.header.
 *   - authStyle 'none', or a null secretObject (unauthenticated discovery
 *     probe — some servers list tools without creds), yields no headers.
 */
function buildAuthHeaders(mcp, secretObject) {
    if (!mcp || mcp.authStyle === 'none' || !mcp.valueTemplate) return {};
    if (!secretObject) return {};
    const name = (mcp.authStyle === 'header' && mcp.header) ? mcp.header : 'Authorization';
    return { [name]: renderValueTemplate(mcp.valueTemplate, secretObject) };
}

/**
 * The behaviour hints an MCP tool may advertise (spec `ToolAnnotations`),
 * narrowed to the booleans the MCP library shows an admin when choosing which
 * tools agents get. Hints are the server's own claim, not a guarantee, so they
 * only ever inform a human; nothing is allowed or refused on their word.
 * Returns null when the tool advertises none.
 */
function pickToolHints(annotations) {
    if (!annotations || typeof annotations !== 'object' || Array.isArray(annotations)) return null;
    const out = {};
    for (const key of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
        if (typeof annotations[key] === 'boolean') out[key] = annotations[key];
    }
    return Object.keys(out).length ? out : null;
}

/** @returns {NormalizedTool | null} */
function normalizeTool(t, warnings) {
    const inputSchema = (t.inputSchema && typeof t.inputSchema === 'object')
        ? t.inputSchema
        : { type: 'object', properties: {} };
    let schemaChars;
    try {
        schemaChars = JSON.stringify(inputSchema).length;
    } catch {
        schemaChars = Infinity; // circular/unserializable — treat as oversize
    }
    if (schemaChars > MAX_TOOL_SCHEMA_CHARS) {
        warnings.push(`Tool "${t.name}" dropped: input schema is ${Number.isFinite(schemaChars) ? schemaChars : 'unserializable'} chars (cap ${MAX_TOOL_SCHEMA_CHARS}).`);
        return null;
    }
    /** @type {NormalizedTool} */
    const tool = {
        name: t.name,
        description: typeof t.description === 'string' ? t.description.slice(0, 2048) : '',
        inputSchema,
    };
    const title = t.title || t.annotations?.title;
    if (typeof title === 'string' && title.trim()) tool.title = title.trim().slice(0, 120);
    const hints = pickToolHints(t.annotations);
    if (hints) tool.annotations = hints;
    const ui = toolUiOf(t);
    if (ui) tool._meta = { ui };
    return tool;
}

/**
 * Normalize listTools() output to [{ name, description, inputSchema, annotations? }],
 * intersect with the definition's toolAllowList (when present), and enforce
 * caps: <= MAX_TOOLS tools, each schema JSON <= MAX_TOOL_SCHEMA_CHARS
 * (oversize tools are dropped, not trimmed). Returns { tools, warnings }.
 */
function normalizeAndFilterTools(rawTools, /** @type {string[] | null} */ toolAllowList = null) {
    const warnings = [];
    const list = Array.isArray(rawTools) ? rawTools.filter(modelVisibleTool) : [];
    const allow = Array.isArray(toolAllowList) ? new Set(toolAllowList.filter(t => typeof t === 'string')) : null;
    const advertised = new Set();
    const seen = new Set();
    /** @type {NormalizedTool[]} */
    const tools = [];

    for (const t of list) {
        if (typeof t.name !== 'string' || !t.name) continue;
        if (!TOOL_NAME.test(t.name)) {
            warnings.push('A tool with an invalid name was skipped.');
            continue;
        }
        advertised.add(t.name);
        if (allow && !allow.has(t.name)) continue;
        if (seen.has(t.name)) {
            warnings.push(`Duplicate tool "${t.name}" ignored (first definition kept).`);
            continue;
        }
        const tool = normalizeTool(t, warnings);
        if (!tool) continue;
        seen.add(t.name);
        tools.push(tool);
    }

    limitTools(tools, warnings, advertised, allow);
    return { tools, warnings };
}

function limitTools(tools, warnings, advertised, allow) {
    if (allow) {
        for (const wanted of allow) {
            // Oversize-dropped tools already carry their own warning above.
            if (!advertised.has(wanted)) warnings.push(`Allow-listed tool "${wanted}" was not advertised by the server.`);
        }
    }
    if (tools.length > MAX_TOOLS) {
        warnings.push(`Server advertised ${tools.length} usable tools; truncated to the first ${MAX_TOOLS}.`);
        tools.length = MAX_TOOLS;
    }
}

/**
 * Derive a cint_-safe tool-name segment from a raw vendor MCP tool name
 * (vendor names may carry dashes, dots, uppercase — all illegal in
 * cint_<slug>_<toolName>): lowercase, every char outside [a-z0-9_] becomes
 * '_', runs of '_' collapse to one, a 't_' prefix is added when the result
 * does not start with a letter, capped at 40 chars, trailing '_' trimmed.
 * Pure — the activation route maps rawName → safeToolName and dedupes
 * collisions with numeric suffixes (the original survives in _cint.rawName).
 */
function safeToolName(name) {
    let s = String(name == null ? '' : name).toLowerCase();
    s = s.replace(/[^a-z0-9_]/g, '_');
    if (!/^[a-z]/.test(s)) s = 't_' + s;
    s = s.replace(/_{2,}/g, '_'); // collapse AFTER prefixing so 't_' + '_x' → 't_x'
    s = s.slice(0, 40);
    s = s.replace(/_+$/, '');     // the cap can expose a trailing '_' — trim last
    return s;
}

/**
 * Map a prefixed agent-facing name (cint_<slug>_<tool>) back to the remote
 * tool name; pass already-bare names through. Slugs contain no underscores,
 * so the prefix is unambiguous.
 */
function resolveRemoteToolName(integration, rawToolName) {
    const name = String(rawToolName || '');
    const slug = integration && integration.slug;
    if (slug && name.startsWith(`cint_${slug}_`)) return name.slice(`cint_${slug}_`.length);
    return name;
}

// ── Definition / connection plumbing ────────────────────────────────

function getMcpBlock(integration, { preferActivated = false } = {}) {
    const working = integration && integration.definition;
    const activated = integration && (integration.activatedDefinition || integration.activated_definition);
    const def = preferActivated ? (activated || working) : (working || activated);
    const mcp = def && def.mcp;
    if (!mcp || typeof mcp !== 'object' || typeof mcp.url !== 'string') {
        throw new Error('Integration has no usable mcp definition.');
    }
    return mcp;
}

/**
 * The v2 client negotiates the 2026 stateless protocol and falls back to
 * initialize for older services. Each client owns a private cache.
 */
function createClient(mcp, secretObject, /** @type {AbortSignal | undefined} */ signal = undefined) {
    const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
    const url = new URL(mcp.url);
    const headers = { ...catalogHeaders(url), ...buildAuthHeaders(mcp, secretObject) };
    const transport = new StreamableHTTPClientTransport(url, {
        requestInit: { headers, redirect: 'error' },
        onInsufficientScope: 'throw',
        fetch: pinnedFetch(url, signal),
    });
    const client = new Client({ name: 'beeflow-custom-integration', version: '1.0.0' }, HTTP_OPTIONS);
    return { client, transport };
}

// ── Connection pool (mcpManager pattern) ────────────────────────────

/** Map<`${integrationId}:${userId}`, { client, transport, url, connectionId, lastUsed, timer }> */
const connectionPool = new Map();
const opening = new Map();

async function closeConnection(poolKey, expectedClient = null) {
    // Drop an in-flight connection too. A key rotation, deletion or
    // deactivation must win even if it races DNS or version negotiation.
    if (!expectedClient) {
        opening.get(poolKey)?.controller.abort();
        opening.delete(poolKey);
    }
    const entry = connectionPool.get(poolKey);
    if (!entry || (expectedClient && expectedClient !== entry.client)) return;
    clearTimeout(entry.timer);
    connectionPool.delete(poolKey);
    try {
        await entry.client.close();
    } catch (err) {
        log.warn('[CustomMCP] Could not close a connection.');
    }
}

function armIdleTimer(poolKey, entry) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => closeConnection(poolKey, entry.client), IDLE_TIMEOUT_MS);
    if (typeof entry.timer.unref === 'function') entry.timer.unref();
    entry.lastUsed = Date.now();
}

/**
 * Get or create the pooled connection for integration+user. A pooled entry
 * is invalidated when the target url or the resolved connection changed
 * (re-activation / credential swap must not reuse a stale auth header).
 */
async function getPooledClient(integration, mcp, secretObject, userId, connectionId) {
    const poolKey = poolKeyFor(integration.id, userId);
    const existing = connectionPool.get(poolKey);
    if (existing && existing.url === mcp.url && existing.connectionId === connectionId) {
        armIdleTimer(poolKey, existing);
        return existing.client;
    }
    const pending = opening.get(poolKey);
    if (pending && pending.url === mcp.url && pending.connectionId === connectionId) return pending.promise;
    // Removing the old map entries is synchronous, even when closing the
    // network channel takes a while. Publish the new promise before awaiting.
    const closed = closeConnection(poolKey);
    const controller = new AbortController();
    const { signal } = controller;
    const promise = closed.then(() => openClient(poolKey, mcp, secretObject, connectionId, signal))
        .finally(() => { if (opening.get(poolKey)?.controller === controller) opening.delete(poolKey); });
    opening.set(poolKey, { url: mcp.url, connectionId, controller, promise });
    return promise;
}

async function openClient(poolKey, mcp, secretObject, connectionId, signal) {
    signal.throwIfAborted();
    await ssrfGuard.assertPublicHttpsTarget(mcp.url);
    signal.throwIfAborted();
    const { client, transport } = createClient(mcp, secretObject);
    try {
        await client.connect(transport, { signal: AbortSignal.any([signal, AbortSignal.timeout(CONNECT_MS)]) });
        signal.throwIfAborted();
    } catch (err) {
        await client.close().catch(() => bestEffort('customMcpClient:failedConnect', new Error('Connection already closed.')));
        throw connectionError(err, secretObject);
    }

    const entry = { client, transport, url: mcp.url, connectionId, lastUsed: Date.now(), timer: null };
    connectionPool.set(poolKey, entry);
    armIdleTimer(poolKey, entry);
    return client;
}

// ── Public API ──────────────────────────────────────────────────────

/**
 * Connect to definition.mcp.url, list tools, normalize + allow-list +
 * cap-enforce them, disconnect. Used by the builder's review/test step
 * (works on the WORKING definition copy).
 *
 * @param {McpIntegration} integration   shaped org_custom_integrations row (kind='mcp_remote')
 * @param {{ secretObject?: SecretObject, signal?: AbortSignal }} [opts]
 *   `secretObject`: decrypted credential for the auth header; null probes unauthenticated
 * @returns {Promise<{ tools: NormalizedTool[], warnings: string[], hasAppResources?: boolean }>}
 */
async function discoverTools(integration, { secretObject = null, signal = AbortSignal.timeout(CONNECT_MS) } = {}) {
    const mcp = getMcpBlock(integration);
    await ssrfGuard.assertPublicHttpsTarget(mcp.url);
    signal.throwIfAborted();
    const { client, transport } = createClient(mcp, secretObject, signal);
    try {
        await client.connect(transport, { signal });
        const listed = await client.listTools({}, { signal });
        // The returned names, descriptions and schemas can be stored, shown
        // to members or supplied to a model. Never persist a reflected key.
        if (secretObject) {
            const serialized = JSON.stringify(listed.tools);
            if (scrubSecrets(serialized, secretObject) !== serialized) throw new Error('Unsafe tool metadata.');
        }
        const discovery = normalizeAndFilterTools(listed.tools, Array.isArray(mcp.toolAllowList) ? mcp.toolAllowList : null);
        if (!mcp.toolAllowList && !discovery.tools.some(t => t._meta?.ui) && await offersAppResources(client, signal)) {
            return { ...discovery, hasAppResources: true };
        }
        return discovery;
    } catch (err) {
        throw connectionError(err, secretObject);
    } finally {
        try { await client.close(); } catch { bestEffort('customMcpClient:discoverTools', new Error('Connection already closed.')); }
    }
}

// A renderer failure after a successful external action is not a failed
// tool call. Retrying that call could repeat the action.
function deliverView(onA2ui, shown) {
    try { onA2ui(shown); } catch { bestEffort('customMcpClient:deliverView', new Error('View unavailable.')); }
}

// When both representations exist, automation steps need the records,
// while interactive calls keep the server's text intended for the model.
function visiblePayload(result, preferStructured) {
    return preferStructured && !result.isError && result.structuredContent != null
        ? JSON.stringify(result.structuredContent) : extractTextContent(result);
}

/**
 * Call one tool on the remote MCP server on behalf of `userId`, resolving
 * the org connection's credential, reusing a pooled connection, and
 * returning scrubbed text capped at MAX_RESULT_CHARS.
 *
 * @param {McpIntegration} integration  shaped row; the ACTIVATED definition is preferred
 * @param {string} rawToolName  remote tool name, or the prefixed cint_<slug>_<name>
 * @param {Record<string, unknown>} args         tool arguments (already schema-checked upstream)
 * @param {string} userId       running user (pool identity + BYO resolution)
 * @param {import('../conversation/a2uiTool.mts').McpA2uiOptions & { preferStructured?: boolean, ui?: import('../conversation/mcpAppHost.mts').McpToolUi }} [view]
 */
async function callTool(integration, rawToolName, args, userId, view = {}) {
    if (!userId) throw new Error('User ID required for custom MCP tool calls');
    const mcp = getMcpBlock(integration, { preferActivated: true });
    const toolName = resolveRemoteToolName(integration, rawToolName);

    if (!TOOL_NAME.test(toolName) || (Array.isArray(mcp.toolAllowList) && !mcp.toolAllowList.includes(toolName))) {
        throw new Error(`Tool "${toolName}" is not allowed for this integration.`);
    }

    const { secretObject, connectionId } = await resolveCredential(integration, mcp, userId);
    const client = await getPooledClient(integration, mcp, secretObject, userId, connectionId);

    try {
        const result = await client.callTool({ name: toolName, arguments: args || {} }, { timeout: 60_000 });
        const payload = visiblePayload(result, view.preferStructured);
        const text = capResultChars(scrubSecrets(payload, secretObject));
        if (!result.isError && view.onA2ui) {
            const shown = await mcpAppFromCall({
                callResult: result, client, serverName: integration.name || 'MCP',
                toolName, toolInput: args, ui: view.ui, turn: view.a2ui,
                containsSecret: value => scrubSecrets(value, secretObject) !== value,
            });
            if (shown) deliverView(view.onA2ui, shown);
        }
        return result.isError ? { error: text || 'The service could not complete this action.' } : text;
    } catch (err) {
        // Failed call → drop the pooled connection so the next call reconnects.
        await closeConnection(poolKeyFor(integration.id, userId), client);
        log.error(`[CustomMCP] Tool call failed: ${integration.slug || integration.id}/${toolName}`);
        throw connectionError(err, secretObject);
    }
}

/**
 * Close every pooled connection of one integration (all users). For when what
 * a pooled client holds is no longer true: a rotated shared credential keeps
 * its connection id, so getPooledClient's own staleness check cannot see it,
 * and a disabled or removed integration must not keep a live session open.
 */
async function closeIntegration(integrationId) {
    const prefix = `${integrationId}:`;
    for (const key of new Set([...connectionPool.keys(), ...opening.keys()])) {
        if (key.startsWith(prefix)) await closeConnection(key);
    }
}

/** Close every pooled connection (shutdown / tests). */
async function closeAll() {
    for (const key of new Set([...connectionPool.keys(), ...opening.keys()])) {
        await closeConnection(key);
    }
}

module.exports = {
    discoverTools,
    callTool,
    closeIntegration,
    closeAll,
    // Pure helpers, exported for unit tests:
    normalizeAndFilterTools,
    pickToolHints,
    renderValueTemplate,
    buildAuthHeaders,
    poolKeyFor,
    safeToolName,
    resolveRemoteToolName,
    scrubSecrets,
    connectionError,
    capResultChars,
    extractTextContent,
    MAX_TOOLS,
    MAX_TOOL_SCHEMA_CHARS,
    MAX_RESULT_CHARS,
};

/**
 * @typedef {{ url: string, authStyle?: string, header?: string, valueTemplate?: string, toolAllowList?: unknown[] }} McpBlock
 * @typedef {{ mcp?: McpBlock, meta?: { catalogId?: string | null } }} McpDefinition
 * @typedef {{ id?: string, slug?: string, name?: string, orgId?: string | null, org_id?: string | null,
 *   definition?: McpDefinition | null, activatedDefinition?: McpDefinition | null, activated_definition?: McpDefinition | null }} McpIntegration
 * @typedef {Record<string, unknown> | null} SecretObject
 * @typedef {{ name: string, title?: string, description: string, inputSchema: object, annotations?: Record<string, boolean>, _meta?: { ui: import('../conversation/mcpAppHost.mts').McpToolUi } }} NormalizedTool
 * @typedef {import('@modelcontextprotocol/client').Client} McpClient
 * @typedef {{ client: McpClient, transport: unknown, url: string, connectionId: string | null, lastUsed: number, timer: ReturnType<typeof setTimeout> | null }} PoolEntry
 */
