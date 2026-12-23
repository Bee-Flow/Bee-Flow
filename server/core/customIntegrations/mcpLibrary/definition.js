// @typecheck strict
/**
 * Turning "install this MCP server" into an mcp_remote custom-integration
 * definition, and checking an endpoint before anything is stored.
 *
 * The library never takes a definition from the browser. It takes a catalogue
 * id (or, where the policy allows, an endpoint plus an auth STYLE) and builds
 * the definition here, so the auth header name, the value template and the
 * credential field are always this module's, never the caller's.
 */

const { HttpError } = require('../../http/errors');
const { hashDefinition } = require('../../../utils/definitionHash.mts');
const { getCatalogEntry, isZenvoicesUrl } = require('./catalog');
const { LIBRARY_SOURCE } = require('./gate');
const deps = require('./deps');

const PROBE_TIMEOUT_MS = 20_000;
const MAX_TOOL_DESCRIPTION_CHARS = 400;
const CREDENTIAL_MAX_CHARS = 4096;

// The single credential field a custom endpoint gets.
const CUSTOM_CREDENTIAL = Object.freeze({ key: 'token', label: 'API key or token' });
// Custom header names an admin may pick for a key; Authorization goes through
// the 'bearer' style. Anything managed by the transport is refused by the
// validator as well, this list just keeps the UI honest.
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The auth part of a definition.
 *   { authStyle: 'none', credential: null }
 * | { authStyle: 'bearer'|'header', header?, valueTemplate, credential: { key, label } }
 *
 * @typedef {NonNullable<ReturnType<typeof getCatalogEntry>>} CatalogEntry
 * @typedef {{ authStyle: string, header?: string, valueTemplate?: string, credential: { key: string, label: string } | null, signIn?: string }} LibraryAuth
 * @typedef {{ style?: string, header?: unknown }} CustomAuthInput
 * @typedef {{ name: string, title?: string, description: string, readOnly: boolean | null, destructive: boolean | null, hasApp?: boolean, revision?: string }} SlimTool
 * @typedef {{ url: string, authStyle: string, valueTemplate?: string, credentials?: { key: string, label: string }[], header?: string, toolAllowList?: string[], discoveredTools?: SlimTool[], hasAppResources?: boolean }} LibraryMcpBlock
 * @param {CatalogEntry} entry
 * @returns {LibraryAuth}
 */
function authFromCatalog(entry) {
    const a = entry.auth || { style: 'none' };
    if (a.style === 'none') return { authStyle: 'none', credential: null };
    // Every catalogue entry with an auth style other than 'none' names its credential.
    const cred = /** @type {NonNullable<typeof a.credential>} */ (a.credential);
    const credential = { key: cred.key, label: cred.label };
    if (a.signIn) return { authStyle: 'bearer', valueTemplate: 'Bearer {{credential.token}}', credential, signIn: entry.id };
    if (a.style === 'bearer') {
        return { authStyle: 'bearer', valueTemplate: `Bearer {{credential.${credential.key}}}`, credential };
    }
    return { authStyle: 'header', header: a.header, valueTemplate: `${a.prefix || ''}{{credential.${credential.key}}}`, credential };
}

/**
 * @param {CustomAuthInput | null} auth
 * @returns {LibraryAuth}
 */
function authFromCustom(auth) {
    const style = auth && auth.style;
    if (!style || style === 'none') return { authStyle: 'none', credential: null };
    if (style === 'bearer') {
        return { authStyle: 'bearer', valueTemplate: `Bearer {{credential.${CUSTOM_CREDENTIAL.key}}}`, credential: { ...CUSTOM_CREDENTIAL } };
    }
    if (style === 'header') {
        const header = typeof auth.header === 'string' ? auth.header.trim() : '';
        if (!HEADER_NAME_RE.test(header)) throw new HttpError(400, 'invalid_header', 'Give the header name the server expects, for example X-Api-Key.');
        // Checked here, before any connection: the probe never runs the
        // validator, and Host/Cookie/proxy headers are the transport's.
        const { isDeniedHeader } = require('../validateCustomIntegration');
        const lower = header.toLowerCase();
        if (isDeniedHeader(header, { forAuth: true }) || lower.startsWith('mcp-')
            || ['accept', 'content-type', 'origin', 'referer', 'last-event-id'].includes(lower)) {
            throw new HttpError(400, 'invalid_header', `"${header}" is managed by the connection itself and cannot carry a key.`);
        }
        return { authStyle: 'header', header, valueTemplate: `{{credential.${CUSTOM_CREDENTIAL.key}}}`, credential: { ...CUSTOM_CREDENTIAL } };
    }
    throw new HttpError(400, 'invalid_auth', 'Authentication is none, bearer or header.');
}

/**
 * What an install request points at: the endpoint, its auth, and the
 * catalogue entry when there is one. Throws a 4xx HttpError for anything the
 * caller got wrong. Does NOT apply the policy (the caller does, so that a
 * probe and an install refuse with the same words).
 * @param {{ catalogId?: string | null, url?: string | null, auth?: CustomAuthInput | null }} target
 */
function resolveTarget({ catalogId = null, url = null, auth = null }) {
    if (catalogId) {
        const entry = getCatalogEntry(catalogId);
        if (!entry) throw new HttpError(404, 'catalog_entry_not_found', 'That server is not in the library.');
        const endpoint = entry.selfHosted || entry.organizationUrl ? String(url || '').trim() : entry.url;
        if (entry.organizationUrl && !isZenvoicesUrl(endpoint)) {
            throw new HttpError(400, 'invalid_url', 'Copy the MCP connection URL from Zenvoices.');
        }
        if (!endpoint) throw new HttpError(400, 'url_required', `Enter the address of your ${entry.name} instance.`);
        return { url: endpoint, auth: authFromCatalog(entry), entry };
    }
    const endpoint = String(url || '').trim();
    if (!endpoint) throw new HttpError(400, 'url_required', 'Enter the server address.');
    return { url: endpoint, auth: authFromCustom(auth), entry: null };
}

/**
 * The mcp block for a definition (or for a throwaway probe).
 * @param {{ url: string, auth: LibraryAuth, toolAllowList?: string[] | null, discoveredTools?: SlimTool[] | null }} opts
 */
function mcpBlock({ url, auth, toolAllowList = null, discoveredTools = null }) {
    /** @type {LibraryMcpBlock} */
    const mcp = { url, authStyle: auth.authStyle };
    if (auth.authStyle !== 'none') {
        mcp.valueTemplate = auth.valueTemplate;
        const cred = /** @type {NonNullable<LibraryAuth['credential']>} */ (auth.credential); // set for every style but 'none'
        mcp.credentials = [{ key: cred.key, label: cred.label }];
        if (auth.authStyle === 'header') mcp.header = auth.header;
    }
    if (Array.isArray(toolAllowList)) mcp.toolAllowList = toolAllowList;
    if (Array.isArray(discoveredTools)) mcp.discoveredTools = discoveredTools;
    return mcp;
}

/**
 * Tool records kept in the definition for the admin UI (which tools exist,
 * which are switched on, what the server says they do). No schemas: those
 * are re-read from the server whenever the tool set changes, and keeping
 * them here would push a big server past the definition size cap.
 * `{{` is defused because the validator rightly refuses any definition that
 * carries a credential-reference lookalike.
 */
// Every brace that touches another brace gets a space after it, so no run of
// braces ('{{', '{{{', …) survives: a single pass of '{{' → '{ {' leaves
// '{{{' as '{ {{'.
const defuseBraces = (/** @type {string} */ s) => s.replace(/\{(?=\{)/g, '{ ').replace(/\}(?=\})/g, '} ');

/**
 * @param {unknown} tools
 * @returns {SlimTool[]}
 */
function slimTools(tools) {
    return (Array.isArray(tools) ? tools : []).map(t => {
        const hints = t.annotations || {};
        return {
            name: t.name,
            ...(t.title && { title: defuseBraces(String(t.title)).slice(0, 120) }),
            revision: hashDefinition(t),
            // Defused first, cut second: the cap holds after the inserted spaces.
            description: defuseBraces(String(t.description || '')).slice(0, MAX_TOOL_DESCRIPTION_CHARS),
            readOnly: typeof hints.readOnlyHint === 'boolean' ? hints.readOnlyHint : null,
            destructive: typeof hints.destructiveHint === 'boolean' ? hints.destructiveHint : null,
            ...(t._meta?.ui?.resourceUri ? { hasApp: true } : {}),
        };
    });
}

/** Ignore reordering. A changed action, including a different input schema
 * or linked view, needs review even when the action keeps the same name.
 * @param {SlimTool[]} tools
 */
function reviewId(tools) {
    return hashDefinition(tools.map(t => t.revision).sort());
}

/** Older library records only have a short description and hints.
 * @param {SlimTool[]} before
 * @param {SlimTool[]} after
 */
function changedActions(before, after) {
    const previous = new Map(before.map(t => [t.name, t]));
    return after.filter(next => {
        const old = previous.get(next.name);
        if (!old) return false;
        if (old.revision) return old.revision !== next.revision;
        return old.readOnly !== next.readOnly || old.destructive !== next.destructive
            || old.description !== next.description || !!old.hasApp !== !!next.hasApp;
    }).map(t => t.name);
}

/**
 * @param {{ url: string, auth: LibraryAuth, entry?: CatalogEntry | null, discoveredTools: unknown, toolAllowList: string[] | null }} opts
 */
function buildDefinition({ url, auth, entry = null, discoveredTools, toolAllowList }) {
    /** @type {{ source: string, catalogId?: string, docsUrl?: string }} */
    const meta = { source: LIBRARY_SOURCE };
    if (entry) meta.catalogId = entry.id;
    if (entry && entry.docsUrl) meta.docsUrl = entry.docsUrl;
    return {
        specVersion: 1,
        meta,
        mcp: mcpBlock({ url, auth, toolAllowList, discoveredTools: slimTools(discoveredTools) }),
    };
}

/**
 * @param {LibraryAuth} auth
 * @param {unknown} value
 */
function secretObjectFor(auth, value) {
    if (auth.signIn) throw new HttpError(409, 'sign_in_required', 'Sign in with the provider first.');
    if (auth.authStyle === 'none' || !auth.credential) return null;
    if (typeof value !== 'string' || !value.trim()) return null;
    return { [auth.credential.key]: value.trim() };
}

/** @param {unknown} value */
function checkCredentialValue(value) {
    if (value === undefined || value === null || value === '') return;
    if (typeof value !== 'string') throw new HttpError(400, 'invalid_credential', 'The key must be text.');
    if (value.includes('\r') || value.includes('\n') || value.includes('\0')) {
        throw new HttpError(400, 'invalid_credential', 'Paste just the key on one line.');
    }
    if (value.length > CREDENTIAL_MAX_CHARS) {
        throw new HttpError(400, 'invalid_credential', `The key is at most ${CREDENTIAL_MAX_CHARS} characters.`);
    }
}

/**
 * Why a connection attempt failed, as a code the UI can turn into a sentence.
 * The underlying messages come from ssrfGuard (deliberately generic) and the
 * MCP SDK ("Error POSTing to endpoint (HTTP 401): …"), already scrubbed of
 * the credential by customMcpClient.
 * @param {(Error & { code?: string }) | null | undefined} err
 */
function classifyConnectError(err) {
    const msg = String((err && err.message) || err || '');
    if (err && err.code === 'probe_timeout') return 'timeout';
    if (/Target address is not allowed/i.test(msg)) return 'blocked_address';
    if (/could not be resolved|ENOTFOUND|EAI_AGAIN/i.test(msg)) return 'unresolvable';
    if (/Only https/i.test(msg)) return 'not_https';
    if (/\b40[13]\b|unauthori[sz]ed|forbidden|invalid[_ ]token/i.test(msg)) return 'auth_failed';
    if (/\b404\b|\b405\b|not found/i.test(msg)) return 'not_mcp';
    if (/redirect/i.test(msg)) return 'redirect';
    if (/timed? ?out|ETIMEDOUT|aborted/i.test(msg)) return 'timeout';
    return 'unreachable';
}

/** @type {Record<string, string>} */
const CONNECT_ERROR_TEXT = {
    timeout: 'The server did not answer within 20 seconds.',
    blocked_address: 'That address points to a private or internal network, which is never allowed.',
    unresolvable: 'That host name does not exist.',
    not_https: 'Only https addresses are allowed.',
    auth_failed: 'The server refused the key. Check that it is correct and has the right permissions.',
    auth_required: 'This server only answers with a key. Add one and try again.',
    not_mcp: 'There is no MCP server at that address.',
    redirect: 'The server redirected the request, which is not followed for safety. Use the final address.',
    unreachable: 'The server could not be reached.',
};

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 */
function withTimeout(promise, ms) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    /** @type {Promise<never>} */
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
            const e = new Error('Connection timed out.');
            e.code = 'probe_timeout';
            reject(e);
        }, ms);
        if (typeof timer.unref === 'function') timer.unref();
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Connect, list the tools, disconnect. Throws HttpError(422, 'connect_<code>')
 * on failure. `toolAllowList` null = every advertised tool.
 * @param {{ url: string, auth: LibraryAuth, secretObject?: import('../customMcpClient').SecretObject, toolAllowList?: string[] | null }} opts
 */
async function discover({ url, auth, secretObject = null, toolAllowList = null }) {
    const client = deps.mcpClient();
    const probe = { id: 'mcp-library-probe', definition: { specVersion: 1, mcp: mcpBlock({ url, auth, toolAllowList }) } };
    try {
        return await withTimeout(client.discoverTools(probe, { secretObject }), PROBE_TIMEOUT_MS);
    } catch (err) {
        let code = classifyConnectError(err);
        if (code === 'auth_failed' && auth.signIn) throw new HttpError(422, 'sign_in_provider', 'Check your account and permissions with the provider.');
        if (code === 'auth_failed' && !secretObject) code = 'auth_required';
        throw new HttpError(422, `connect_${code}`, CONNECT_ERROR_TEXT[code]);
    }
}

module.exports = {
    PROBE_TIMEOUT_MS,
    CUSTOM_CREDENTIAL,
    authFromCatalog,
    authFromCustom,
    resolveTarget,
    mcpBlock,
    slimTools,
    reviewId,
    changedActions,
    buildDefinition,
    secretObjectFor,
    checkCredentialValue,
    classifyConnectError,
    discover,
};
