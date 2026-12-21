// @typecheck
/**
 * MCP Manager — Per-user, server-wide stdio and HTTP connections
 *
 * Spawns MCP servers as child processes (npx, uv, etc.) via StdioClientTransport.
 * Maintains per-user connection pools with idle timeouts for efficient reuse.
 * 
 * Admin defines servers (command + args + required env vars).
 * Users provide credentials in their settings.
 * At runtime, processes are spawned with user-specific env vars.
 * 
 * HTTP uses negotiation. Local processes use initialize to avoid a second spawn.
 */

const path = require('path');
const { buildMcpChildEnv } = require('./mcpChildEnv');
const mcpStore = require('../stores/mcpStore');
const configStore = require('../stores/configStore');
const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');
const { serverTransport, CLIENT_OPTIONS, HTTP_OPTIONS, CONNECT_MS } = require('./customIntegrations/mcpTransport.mts');
const { modelVisibleTool } = require('./conversation/mcpAppHost.mts');
const { scrubSecrets, connectionError, capResultChars, extractTextContent } = require('./mcpResult.mts');
const { hashDefinition } = require('../utils/definitionHash.mts');

/** Repo root of this service — `/app` in the Docker image. */
const SERVER_ROOT = path.resolve(__dirname, '..');

/**
 * Resolve args of BUNDLED first-party MCP servers (server/mcpServers/**) to
 * absolute paths.
 *
 * Their catalog entry stores a repo-relative path so it stays portable, but the
 * spawned child inherits the API process's cwd — `/app` in Docker, the repo root
 * under some dev launchers — so a relative path is not reliably resolvable.
 * Everything else (npx packages, absolute paths, flags) is passed through
 * untouched.
 * @param {string[]} [args]
 */
function resolveBundledArgs(args = []) {
    return (Array.isArray(args) ? args : []).map((arg) =>
        typeof arg === 'string' && arg.startsWith('mcpServers/')
            ? path.join(SERVER_ROOT, arg)
            : arg
    );
}

/** A tools/list entry as the tools cache keeps it, with its MCP Apps View (core/conversation/mcpAppHost.mts). */
const cachedToolOf = (/** @type {Parameters<typeof import('./conversation/mcpAppHost.mts').cachedMcpToolOf>[0]} */ t) => require('./conversation/mcpAppHost.mts').cachedMcpToolOf(t);

/** Lazy-loaded SDK modules (ESM dynamic import) */
let _Client = null;
let _StdioClientTransport = null;

function clientOptions(transport) {
    return transport === 'http' ? HTTP_OPTIONS : CLIENT_OPTIONS;
}

async function loadSDK() {
    if (_Client && _StdioClientTransport) return;
    const clientMod = await import('@modelcontextprotocol/client');
    const transportMod = await import('@modelcontextprotocol/client/stdio');
    _Client = clientMod.Client;
    _StdioClientTransport = transportMod.StdioClientTransport;
}

/**
 * Per-user connection pool: Map<`${userId}:${serverId}`, { client, transport, lastUsed, timer }>
 * Connections are kept alive for IDLE_TIMEOUT_MS then auto-closed.
 */
const connectionPool = new Map();
const connecting = new Map(); // poolKey → the connection being opened
const IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Initialize: pre-cache tool definitions from all enabled servers.
 * Called once at server startup. Does NOT spawn processes — just loads config.
 */
async function initialize() {
    try {
        await loadSDK();
        await mcpStore.ready; // Ensure table exists before querying
        const servers = await mcpStore.getEnabledServers();
        log.info(`[MCP] Initialized — ${servers.length} server definition(s) loaded`);
    } catch (err) {
        log.error('[MCP] Initialize error:', /** @type {Error} */ (err).message);
    }
}

// A shared tool cache and the chat must never publish a credential a
// provider echoed. Treat the raw token of an Authorization value as private too.
function privateValues(credentials) {
    const raw = credentials.AUTHORIZATION?.replace(/^(?:Bearer|Basic)\s+/i, '');
    return raw ? { ...credentials, __authorization: raw } : credentials;
}

function safeTools(list, secrets) {
    const tools = (list || []).filter(modelVisibleTool).map(cachedToolOf);
    const serialized = JSON.stringify(tools);
    if (scrubSecrets(serialized, secrets) !== serialized) throw new Error('Unsafe MCP tool metadata.');
    return tools;
}

async function connectionSettings(serverId, userId, toolName) {
    let server = await mcpStore.getServer(serverId);
    if (server?.enabled && !server.tools_cache?.length) {
        await discoverWithUserCreds(serverId, userId);
        server = await mcpStore.getServer(serverId);
    }
    if (!server?.enabled || !(server.tools_cache || []).some(t => t.name === toolName && modelVisibleTool(t))) {
        throw new Error('MCP action unavailable.');
    }
    const userEnv = {};
    for (const cred of server.required_credentials || []) {
        const value = await configStore.getSecret(`mcp_cred_${serverId}_${cred.key}_user_${userId}`);
        if (value) userEnv[cred.key] = value;
    }
    // A changed definition or a credential rotated in a different process
    // invalidates both a pooled client and an in-flight connection.
    const { command, args, transport, url } = server;
    const fingerprint = hashDefinition({ command, args, transport, url, userEnv });
    return { server, userEnv, fingerprint };
}

async function getConnection(serverId, userId, toolName) {
    const poolKey = `${userId}:${serverId}`;
    const settings = await connectionSettings(serverId, userId, toolName);
    const { fingerprint } = settings;
    const existing = connectionPool.get(poolKey);
    if (existing?.fingerprint === fingerprint) {
        clearTimeout(existing.timer);
        existing.timer = setTimeout(() => closeConnection(poolKey, existing.client), IDLE_TIMEOUT_MS);
        existing.timer.unref?.();
        return existing;
    }
    const pending = connecting.get(poolKey);
    if (pending?.fingerprint === fingerprint) return pending.promise;
    const closed = closeConnection(poolKey);
    const controller = new AbortController();
    const promise = closed.then(() => openConnection(settings, poolKey, controller.signal))
        .finally(() => { if (connecting.get(poolKey)?.controller === controller) connecting.delete(poolKey); });
    connecting.set(poolKey, { fingerprint, controller, promise });
    return promise;
}

async function openConnection({ server, userEnv, fingerprint }, poolKey, signal) {
    await loadSDK();
    signal.throwIfAborted();
    const secrets = privateValues(userEnv);
    const client = new _Client({ name: 'beeflow-agent', version: '1.0.0' }, clientOptions(server.transport));
    try {
        const transport = transportFor(server, userEnv);
        await client.connect(transport, { signal: AbortSignal.any([signal, AbortSignal.timeout(CONNECT_MS)]) });
        signal.throwIfAborted();
        const timer = setTimeout(() => closeConnection(poolKey, client), IDLE_TIMEOUT_MS);
        timer.unref?.();
        const entry = { client, fingerprint, secrets, timer };
        connectionPool.set(poolKey, entry);
        return entry;
    } catch (err) {
        try { await client.close(); } catch { bestEffort('mcpManager:failedConnect', new Error('Connection already closed.')); }
        throw connectionError(err, secrets);
    }
}

function transportFor(server, userEnv) {
    if (server.transport === 'http') {
        if (!server.url) throw new Error('Missing MCP address.');
        return serverTransport(server.url, userEnv);
    }
    if (!server.command) throw new Error('Missing MCP command.');
    return new _StdioClientTransport({
        command: server.command,
        args: resolveBundledArgs(server.args),
        // The same restricted environment for tests and real tool calls.
        env: buildMcpChildEnv(userEnv),
        stderr: 'ignore',
    });
}

/**
 * Close a pooled connection.
 * @param {string} poolKey
 */
async function closeConnection(poolKey, expectedClient = null) {
    if (!expectedClient) {
        connecting.get(poolKey)?.controller.abort();
        connecting.delete(poolKey);
    }
    const entry = connectionPool.get(poolKey);
    if (!entry || (expectedClient && expectedClient !== entry.client)) return;

    clearTimeout(entry.timer);
    connectionPool.delete(poolKey);

    try {
        await entry.client.close();
    } catch (err) {
        log.warn('[MCP] Error closing connection.');
    }
}

/**
 * Get all MCP tools formatted as OpenAI function-calling tools.
 * Uses cached tool definitions from the store (no process spawning).
 */
async function getAllToolsAsOpenAI() {
    const tools = [];
    try {
        const servers = await mcpStore.getEnabledServers();
        log.info(`[MCP-DEBUG] getAllToolsAsOpenAI: ${servers.length} enabled servers found`);

        for (const server of servers) {
            const cacheLen = (server.tools_cache || []).length;
            log.info(`[MCP-DEBUG]   Server "${server.id}": enabled=${server.enabled}, tools_cache=${cacheLen}, status=${server.status}`);
            for (const tool of (server.tools_cache || [])) {
                // MCP Apps: a tool whose visibility leaves out "model" is only for its own View, never offered to the AI.
                if (!modelVisibleTool(tool)) continue;
                const prefixedName = `mcp_${server.id}_${tool.name}`.replace(/[^a-zA-Z0-9_]/g, '_');
                tools.push({
                    type: 'function',
                    function: {
                        name: prefixedName,
                        description: tool.description || `MCP tool: ${tool.name}`,
                        parameters: tool.inputSchema || { type: 'object', properties: {} },
                    },
                    _mcp: { serverId: server.id, serverName: server.name || null, originalName: tool.name }, // name: builder catalogue "MCP · <name>"
                });
            }
        }
        log.info(`[MCP-DEBUG] getAllToolsAsOpenAI: returning ${tools.length} total MCP tools`);
    } catch (err) {
        log.error('[MCP] Error loading tools:', /** @type {Error} */ (err).message);
    }

    return tools;
}

/**
 * Call an MCP tool by its prefixed name (e.g. "mcp_github_create_issue").
 * Finds the server, spawns/reuses connection with user's env, and calls the tool.
 */
async function callToolByPrefixedName(prefixedName, args, userId, /** @type {import('./conversation/a2uiTool.mts').McpA2uiOptions} */ opts = {}) {
    // Find which server and tool this belongs to
    const servers = await mcpStore.getEnabledServers();

    for (const server of servers) {
        for (const tool of (server.tools_cache || [])) {
            if (!modelVisibleTool(tool)) continue;
            const expected = `mcp_${server.id}_${tool.name}`.replace(/[^a-zA-Z0-9_]/g, '_');
            if (expected === prefixedName) {
                return await callTool(server.id, tool.name, args, userId, opts);
            }
        }
    }

    throw new Error(`MCP tool not found: ${prefixedName}`);
}

/**
 * Call a tool on a specific MCP server for a specific user.
 */
async function callTool(serverId, toolName, args = {}, userId, /** @type {import('./conversation/a2uiTool.mts').McpA2uiOptions} */ opts = {}) {
    if (!userId) throw new Error('User ID required for MCP tool calls');

    const { client, secrets } = await getConnection(serverId, userId, toolName);
    const containsSecret = text => scrubSecrets(text, secrets) !== text;

    // OTel MCP metric — best-effort, PII-safe (server id + tool name only, no args).
    const _t0 = process.hrtime.bigint();
    /** @param {string} status */
    const _recMcp = (status) => {
        try {
            require('../telemetry/metrics').recordMcpCall({
                server: serverId, tool: toolName, status,
                durationMs: Number(process.hrtime.bigint() - _t0) / 1e6,
            });
        } catch (err) { bestEffort('core/mcpManager:_recMcp', err); /* telemetry is best-effort */ }
    };

    try {
        const result = await client.callTool({ name: toolName, arguments: args }, { timeout: 60_000 });
        _recMcp(result.isError ? 'error' : 'ok');
        if (!result.isError && opts.onA2ui) {
            await require('./conversation/a2uiTool.mts').offerMcpA2ui(result, client, opts, containsSecret);
            await require('./conversation/mcpAppHost.mts').offerMcpApp({
                serverId, toolName, args, result, client, opts, containsSecret,
                getServer: (/** @type {string} */ id) => mcpStore.getServer(id),
            });
        }
        return capResultChars(scrubSecrets(extractTextContent(result), secrets));
    } catch (err) {
        _recMcp('error');
        await closeConnection(`${userId}:${serverId}`, client);
        log.warn('[MCP] A tool call failed.');
        throw connectionError(err, secrets);
    }
}

/**
 * Test a command by spawning it temporarily and discovering tools.
 * Used by admin to validate server config before saving.
 * Returns { success, tools, error }.
 * @param {string} [transportType]
 * @param {string[]} [args]
 */
async function testCommand(command, args = [], envVars = {}, transportType = 'stdio', url = null) {
    await loadSDK();
    let client;
    const secrets = privateValues(envVars);
    try {
        const transport = transportFor({ transport: transportType, url, command, args }, envVars);
        client = new _Client({ name: 'beeflow-test', version: '1.0.0' }, clientOptions(transportType));
        const signal = AbortSignal.timeout(CONNECT_MS);
        await client.connect(transport, { signal });

        const result = await client.listTools({}, { signal });
        const tools = safeTools(result.tools, secrets);

        return { success: true, tools, error: null };
    } catch (err) {
        return { success: false, tools: [], error: connectionError(err, secrets).message };
    } finally {
        if (client) {
            try { await client.close(); } catch { bestEffort('mcpManager:closeTestClient', new Error('Connection already closed.')); }
        }
    }
}

/**
 * Discover tools from a server by spawning it temporarily.
 * Updates the tools_cache in the store.
 * @param {string} serverId
 */
async function refreshServerTools(serverId) {
    const server = await mcpStore.getServer(serverId);
    if (!server) throw new Error('Server not found');

    const result = await testCommand(server.command, server.args || [], {}, server.transport || 'stdio', server.url);
    if (result.success) {
        await mcpStore.updateServer(serverId, {
            tools_cache: result.tools,
            status: 'ready',
            error: null,
        });
        return result.tools;
    }
    // A credential-gated server can't be probed without creds (set per-user in
    // Settings). That's not a hard error — mark it pending so the admin UI shows
    // a friendly "awaiting credentials" state, and discover tools later (on the
    // user's first authenticated connection / when they save credentials).
    const pending = (server.required_credentials || []).length > 0;
    await mcpStore.updateServer(serverId, {
        status: pending ? 'pending_credentials' : 'error',
        error: pending ? null : result.error,
    });
    if (pending) return [];
    throw new Error(result.error);
}

/** @typedef {Parameters<typeof mcpStore.createServer>[0]} AddServerArgs the definition mcpStore.createServer stores */
/**
 * Add a new server definition, test it, and cache tools.
 * @param {AddServerArgs} param0
 */
async function addServer({ id, name, command, args = [], required_credentials = [], transport = 'stdio', url, category, description, icon, source = 'manual' }) {
    // Save to store
    await mcpStore.createServer({ id, name, command, args, required_credentials, transport, url, category, description, icon, source });

    // Test and cache tools. Many servers list their tools without credentials
    // (creds are only needed to *call* a tool) and discover fine here. Others
    // (e.g. Google Search Console) crash at startup without their env vars — for
    // those we can't probe at install time, so mark them pending_credentials
    // rather than surfacing a scary connection error with no path forward.
    const pending = (required_credentials || []).length > 0;
    try {
        const result = await testCommand(command, args, {}, transport, url);
        if (result.success) {
            await mcpStore.updateServer(id, {
                tools_cache: result.tools,
                status: 'ready',
                error: null,
            });
        } else {
            await mcpStore.updateServer(id, {
                status: pending ? 'pending_credentials' : 'error',
                error: pending ? null : result.error,
            });
        }
    } catch (err) {
        await mcpStore.updateServer(id, {
            status: pending ? 'pending_credentials' : 'error',
            error: pending ? null : /** @type {Error} */ (err).message,
        });
    }

    return mcpStore.getServer(id);
}

/**
 * Remove a server — close all connections and delete from store.
 * @param {string} serverId
 */
async function removeServer(serverId) {
    // Close all user connections for this server
    for (const key of new Set([...connectionPool.keys(), ...connecting.keys()])) {
        if (key.endsWith(`:${serverId}`)) {
            await closeConnection(key);
        }
    }
    return mcpStore.deleteServer(serverId);
}

/**
 * Get summary info about all servers (for admin API).
 */
async function getServersSummary() {
    return mcpStore.listServers();
}

/**
 * Get servers needing credentials for a specific user (for user settings).
 * @param {string} userId
 */
async function getServersForUser(userId) {
    const servers = await mcpStore.getEnabledServers();
    const result = [];

    for (const server of servers) {
        const credentials = [];
        if (server.required_credentials && server.required_credentials.length > 0) {
            for (const cred of server.required_credentials) {
                const hasValue = !!(await configStore.getSecret(`mcp_cred_${server.id}_${cred.key}_user_${userId}`));
                credentials.push({
                    key: cred.key,
                    label: cred.label || cred.key,
                    description: cred.description || '',
                    configured: hasValue,
                });
            }
        }

        result.push({
            id: server.id,
            name: server.name,
            description: server.description || '',
            icon: server.icon || '🔌',
            toolCount: (server.tools_cache || []).length,
            credentials,
            allConfigured: credentials.length === 0 || credentials.every(c => c.configured),
        });
    }

    return result;
}

/**
 * Discover + cache a server's tools using a specific user's stored credentials.
 * No-op unless the server still lacks tools AND the user has supplied every
 * required credential. This is how credential-gated servers (which can't be
 * probed at admin-install time) get their tools_cache populated so agents can
 * use them.
 * @param {string} userId
 * @param {string} serverId
 */
async function discoverWithUserCreds(serverId, userId) {
    const server = await mcpStore.getServer(serverId);
    if (!server || !server.enabled) return;
    if ((server.tools_cache || []).length > 0 && server.status === 'ready') return;

    const userEnv = {};
    for (const cred of (server.required_credentials || [])) {
        const v = await configStore.getSecret(`mcp_cred_${serverId}_${cred.key}_user_${userId}`);
        if (!v) return; // wait until every credential is present
        userEnv[cred.key] = v;
    }

    const result = await testCommand(server.command, server.args || [], userEnv, server.transport || 'stdio', server.url);
    if (result.success) {
        await mcpStore.updateServer(serverId, { tools_cache: result.tools, status: 'ready', error: null });
    }
}

/**
 * Save a user's credential for an MCP server.
 * @param {string} userId
 */
async function saveUserCredential(userId, serverId, credKey, value) {
    const server = await mcpStore.getServer(serverId);
    if (!server?.required_credentials?.some(entry => entry.key === credKey)) {
        const { HttpError } = require('./http/errors');
        throw new HttpError(400, 'invalid_credential', 'Choose the sign-in field for this service.');
    }
    await configStore.setSecret(`mcp_cred_${serverId}_${credKey}_user_${userId}`, value || '');
    // Close any existing connection so it re-spawns with new creds
    const poolKey = `${userId}:${serverId}`;
    await closeConnection(poolKey);
    // Now that a credential has changed, try to (re)discover this server's tools
    // with the user's full credential set — bootstraps credential-gated servers.
    try {
        await discoverWithUserCreds(serverId, userId);
    } catch (err) {
        log.warn('[MCP] Post-credential tool discovery failed.');
    }
}

/**
 * Close every pooled connection of one user (an account that is deleted). Pool keys are `${userId}:${serverId}`.
 * @param {string} userId
 */
async function disconnectUser(userId) {
    const prefix = `${userId}:`;
    for (const key of new Set([...connectionPool.keys(), ...connecting.keys()])) {
        if (userId && key.startsWith(prefix)) await closeConnection(key);
    }
}

module.exports = {
    initialize, getAllToolsAsOpenAI, callToolByPrefixedName, callTool, testCommand, refreshServerTools, addServer, removeServer,
    getServersSummary, getServersForUser, saveUserCredential, resolveBundledArgs, disconnectUser,
    _setSdkForTests: ({ Client, StdioClientTransport }) => { _Client = Client; _StdioClientTransport = StdioClientTransport; },
};
