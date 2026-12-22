/**
 * mcpAppHost.mts: Bee Flow as an MCP Apps host (the MCP Apps extension, SEP-1865, spec 2026-01-26).
 *
 * An MCP tool whose definition carries `_meta.ui.resourceUri` (a `ui://` address) comes with its own View: an HTML
 * document the server hands over with resources/read (mimeType `text/html;profile=mcp-app`). After such a call, and
 * only when the turn offers rich visuals (the organisation switched them on, the client draws surfaces, a person is
 * there: ./a2uiVisual.mts), the View is read and shown as an A2UI surface whose root is an `McpApp` component, with
 * the tool's input and result, which the browser passes to the View over the MCP Apps bridge
 * (agent-hub/src/components/chat/visual/McpAppFrame.tsx). The tool's text still reaches the model unchanged.
 *
 * Kept to what the spec asks of a host that renders but does not let the View act:
 *   - the resource is read with a time-out and a size cap (A2UI_LIMITS.mcpAppBytes for html, input and result);
 *   - `_meta.ui.csp` domains are validated (https / wss origins, a `*.` subdomain wildcard, at most 16 each) and
 *     kept on the component's `@metadata.extensions.beeflow_mcp_app`; the browser applies them only on a separate
 *     sandbox origin (SANDBOX_ORIGIN), never in the default srcdoc frame, which has no network at all;
 *   - the result for the View is the text parts of the CallToolResult plus its structuredContent (images and other
 *     binary parts stay out of the stored answer);
 *   - tools/call from the View is refused in the browser (this round).
 * Any failure shows nothing and is logged at debug level: the tool's answer to the model is never affected.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { MCP_APP_BYTES, showHtmlSurface, type VisualTurn } from './a2uiVisual.mts';
import type { A2uiShown } from './a2uiTool.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { debug: (msg: string) => void };

export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';
const UI_SCHEME = 'ui://';
const MAX_URI_LENGTH = 2048;
const MAX_DOMAINS = 16;
const TITLE_CHARS = 120;
/** The longest an MCP server may take to hand over a UI resource (shared with A2UI templates). */
const RESOURCE_TIMEOUT_MS = () => envInt('MCP_A2UI_TEMPLATE_TIMEOUT_MS', 15_000, { min: 1000 });

/** What Bee Flow keeps of a tool definition's `_meta.ui`. */
export interface McpToolUi {
    resourceUri: string;
    visibility?: string[];
}

/** The network a View declared, after validation; applied only on a separate sandbox origin. */
export interface McpAppCsp {
    connectDomains: string[];
    resourceDomains: string[];
}

interface ResourceContent { uri?: string; mimeType?: string; text?: string; blob?: string; _meta?: unknown }
export interface McpAppClient {
    readResource(params: { uri: string }, options?: { timeout?: number }): Promise<{ contents?: ResourceContent[] }>;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A `ui://` address within the length cap, without whitespace; else null. */
export function uiResourceUri(value: unknown): string | null {
    if (typeof value !== 'string' || !value.startsWith(UI_SCHEME) || value.length > MAX_URI_LENGTH || value.length === UI_SCHEME.length) return null;
    for (const ch of value) if (ch.trim() === '' || ch.charCodeAt(0) < 32) return null;
    return value;
}

/** An app-only helper may have no resourceUri of its own. Check its
 * visibility separately, on raw tools as well as older cache entries. */
export function modelVisibleTool(tool: unknown): boolean {
    if (!isObject(tool)) return false;
    const meta = isObject(tool._meta) ? tool._meta : {};
    const ui = meta.ui ?? tool.ui;
    if (!isObject(ui) || !('visibility' in ui)) return true;
    return Array.isArray(ui.visibility) && ui.visibility.includes('model');
}

/** The `_meta.ui` of a tool definition (tools/list), or the spec's older flat key `_meta["ui/resourceUri"]`. */
export function toolUiOf(tool: unknown): McpToolUi | null {
    const meta = isObject(tool) ? tool._meta : undefined;
    if (!isObject(meta)) return null;
    const ui = isObject(meta.ui) ? meta.ui : {};
    const resourceUri = uiResourceUri(ui.resourceUri ?? meta['ui/resourceUri']);
    if (!resourceUri) return null;
    const visibility = Array.isArray(ui.visibility) ? ui.visibility.filter((v): v is string => v === 'model' || v === 'app') : undefined;
    return visibility?.length ? { resourceUri, visibility } : { resourceUri };
}

/** A URL that is nothing but an origin with a dotted host, in one of these protocols. */
function isBareOrigin(url: URL, protocols: readonly string[]): boolean {
    if (!protocols.includes(url.protocol) || url.username || url.password) return false;
    if (url.pathname !== '/' || url.search || url.hash) return false;
    return !url.hostname.includes('*') && url.hostname.includes('.');
}

/** One declared origin as Bee Flow allows it: `https://host[:port]` or `https://*.host` (wss too for connect). */
export function cspOrigin(value: unknown, protocols: readonly string[]): string | null {
    if (typeof value !== 'string' || value.length > 253) return null;
    const wildcard = value.includes('://*.');
    const probe = wildcard ? value.replace('://*.', '://wildcard.') : value;
    let url: URL;
    try { url = new URL(probe); } catch { return null; }
    if (!isBareOrigin(url, protocols)) return null;
    const origin = url.origin;
    if (origin !== probe && `${origin}/` !== probe) return null;
    return wildcard ? origin.replace('://wildcard.', '://*.') : origin;
}

function domainList(value: unknown, protocols: readonly string[]): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const v of value) {
        const origin = cspOrigin(v, protocols);
        if (origin && !out.includes(origin)) out.push(origin);
        if (out.length >= MAX_DOMAINS) break;
    }
    return out;
}

/** The validated `_meta.ui.csp` of a UI resource. */
export function mcpAppCspOf(meta: unknown): McpAppCsp {
    const ui = isObject(meta) && isObject(meta.ui) ? meta.ui : {};
    const csp = isObject(ui.csp) ? ui.csp : {};
    return {
        connectDomains: domainList(csp.connectDomains, ['https:', 'wss:']),
        resourceDomains: domainList(csp.resourceDomains, ['https:']),
    };
}

/** The View's HTML from a resources/read answer, or null. */
function viewHtmlOf(contents: ResourceContent[] | undefined, uri: string): { html: string; meta: unknown } | null {
    for (const c of contents ?? []) {
        if (c.uri !== uri) continue;
        const mime = (c.mimeType ?? '').toLowerCase().split(' ').join('');
        if (mime !== MCP_APP_MIME_TYPE) continue;
        if (typeof c.text === 'string') return { html: c.text, meta: c._meta };
        if (typeof c.blob === 'string') return { html: Buffer.from(c.blob, 'base64').toString('utf8'), meta: c._meta };
    }
    return null;
}

/** The part of a CallToolResult the View gets: text parts, structuredContent, isError. */
export function viewResultOf(callResult: unknown): Record<string, unknown> {
    const r = isObject(callResult) ? callResult : {};
    const content = Array.isArray(r.content)
        ? r.content.filter((c): c is { type: 'text'; text: string } => isObject(c) && c.type === 'text' && typeof c.text === 'string').map((c) => ({ type: 'text', text: c.text }))
        : [];
    return {
        content,
        ...(isObject(r.structuredContent) ? { structuredContent: r.structuredContent } : {}),
        ...(r.isError === true ? { isError: true } : {}),
    };
}

export interface McpAppCall {
    callResult: unknown;
    client: McpAppClient;
    serverName: string;
    toolName: string;
    /** The tool definition's title (or annotations.title), when it has one. */
    toolTitle?: string | null;
    toolInput: unknown;
    /** The tool definition's `_meta.ui`, when the cache has it; the result's own `_meta.ui` is the fallback. */
    ui?: McpToolUi | null;
    turn: VisualTurn | null | undefined;
    /** A credentialled client can refuse a view that reflects sensitive values. */
    containsSecret?: (serialized: string) => boolean;
}

/** The McpApp component of one call's View: what the frame shows, and the call it belongs to. */
function mcpAppComponent(call: McpAppCall, uri: string, view: { html: string; meta: unknown }): Record<string, unknown> {
    return {
        component: 'McpApp',
        title: (call.toolTitle || call.toolName).slice(0, TITLE_CHARS),
        html: view.html,
        serverName: call.serverName.slice(0, TITLE_CHARS),
        resourceUri: uri,
        toolName: call.toolName,
        toolInput: isObject(call.toolInput) ? call.toolInput : {},
        toolResult: viewResultOf(call.callResult),
        '@metadata': { extensions: { beeflow_mcp_app: mcpAppCspOf(view.meta) } },
    };
}

function viewUri(call: McpAppCall) {
    return uiResourceUri(call.ui?.resourceUri) ?? toolUiOf(call.callResult)?.resourceUri ?? null;
}

/** The View of an MCP tool call as an McpApp surface, or null (not offered, no View, too large, refused). */
export async function mcpAppFromCall(call: McpAppCall): Promise<A2uiShown | null> {
    const turn = call.turn;
    if (!turn?.enabled || turn.richVisuals !== true) return null;
    const uri = viewUri(call);
    if (!uri) return null;
    try {
        const res = await call.client.readResource({ uri }, { timeout: RESOURCE_TIMEOUT_MS() });
        const view = viewHtmlOf(res.contents, uri);
        if (!view || !view.html.trim()) return null;
        const component = mcpAppComponent(call, uri, view);
        const bytes = ['html', 'toolInput', 'toolResult']
            .reduce((sum, key) => sum + Buffer.byteLength(key === 'html' ? view.html : JSON.stringify(component[key]), 'utf8'), 0);
        if (bytes > MCP_APP_BYTES()) {
            log.debug(`[McpApp] ${call.serverName}/${call.toolName}: View not shown, ${bytes} bytes is over the cap`);
            return null;
        }
        if (call.containsSecret?.(JSON.stringify(component))) return null;
        const out = showHtmlSurface(component, turn, 'mcp_app');
        if ('errors' in out) {
            log.debug(`[McpApp] ${call.serverName}/${call.toolName}: View not shown, ${out.errors.length} validation error(s), first at ${out.errors[0]?.path}`);
            return null;
        }
        return out.shown;
    } catch {
        log.debug(`[McpApp] ${call.serverName}/${call.toolName}: View unavailable`);
        return null;
    }
}

// ── The MCP manager's side (core/mcpManager.js) ─────────────────────────────

interface ListedTool { name: string; description?: string; inputSchema?: object; title?: unknown; annotations?: { title?: unknown }; _meta?: unknown }

/**
 * A tools/list entry as the tools cache keeps it. `ui` is the tool's View (`_meta.ui`) and `title` its display name;
 * both only when the server sent them.
 */
export function cachedMcpToolOf(t: ListedTool) {
    const ui = toolUiOf(t);
    const title = typeof t.title === 'string' ? t.title : typeof t.annotations?.title === 'string' ? t.annotations.title : null;
    return {
        name: t.name,
        description: t.description || '',
        inputSchema: t.inputSchema || { type: 'object', properties: {} },
        ...(title ? { title } : {}),
        ...(ui ? { ui } : {}),
    };
}

interface CachedServer { name?: string | null; tools_cache?: Array<{ name?: string; title?: string | null; ui?: McpToolUi | null }> | null }

export interface OfferMcpAppInput {
    containsSecret?: (serialized: string) => boolean;
    serverId: string;
    toolName: string;
    args: unknown;
    result: unknown;
    client: McpAppClient;
    opts: { a2ui?: unknown; onA2ui?: (shown: A2uiShown) => void };
    /** The server row with its tools cache (mcpStore.getServer). */
    getServer: (serverId: string) => Promise<CachedServer | null | undefined>;
}

/** After an MCP call: the tool's View as a surface for the chat, only on a turn that offers rich visuals. Never throws. */
export async function offerMcpApp({ serverId, toolName, args, result, client, opts, getServer, containsSecret }: OfferMcpAppInput): Promise<void> {
    const turn = opts.a2ui as VisualTurn | null | undefined;
    if (!turn?.enabled || turn.richVisuals !== true || !opts.onA2ui) return;
    try {
        const server = await getServer(serverId);
        const tool = (server?.tools_cache || []).find(t => t.name === toolName);
        const shown = await mcpAppFromCall({
            callResult: result, client, serverName: server?.name || serverId, toolName,
            toolTitle: tool?.title ?? null, toolInput: args, ui: tool?.ui ?? null, turn, containsSecret,
        });
        if (shown) opts.onA2ui(shown);
    } catch {
        log.debug(`[McpApp] ${serverId}/${toolName}: View unavailable`);
    }
}
