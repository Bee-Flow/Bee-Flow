/**
 * The HTTP client speaks the current protocol and negotiates with servers
 * that still need initialize. There is no stdio import or automatic OAuth
 * retry here. A probe cannot run a tool or change a user's permissions.
 */
import { StreamableHTTPClientTransport, type FetchLike } from '@modelcontextprotocol/client';
import { createRequire } from 'node:module';
import { REMOTE_CATALOG } from '../../shared/mcp/catalog.mts';
import { MCP_APP_MIME_TYPE, uiResourceUri } from '../conversation/mcpAppHost.mts';

const nodeRequire = createRequire(import.meta.url);
const guard = nodeRequire('./ssrfGuard.js') as { safeFetch: FetchLike };
const MAX_PAGES = 10;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
export const CONNECT_MS = 20_000;
// SDK v2 aggregates all tools/list cursor pages. Cap the walk as well as
// the size of each page. Never log the vendor's diagnostics or payloads.
export const CLIENT_OPTIONS = {
    capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [MCP_APP_MIME_TYPE] } } },
    listMaxPages: MAX_PAGES,
    logger: {},
};
export const HTTP_OPTIONS = { ...CLIENT_OPTIONS, versionNegotiation: { mode: 'auto' as const } };

// Some services advertise app resources separately from tools. This indicates
// support on the server, not that any particular action opens a view. No
// resource content is fetched in setup. This check is optional and bounded.
export async function offersAppResources(client: Pick<import('@modelcontextprotocol/client').Client, 'getServerCapabilities' | 'listResources'>, signal: AbortSignal) {
    if (!client.getServerCapabilities()?.resources) return false;
    try {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(2500)]);
        const { resources } = await client.listResources({}, { signal: deadline });
        return resources.some(r => uiResourceUri(r.uri) && r.mimeType?.toLowerCase().replaceAll(' ', '') === MCP_APP_MIME_TYPE);
    } catch {
        // A server can disable resources/list while still allowing tools/list.
        return false;
    }
}

// A compressed response can be much larger than its Content-Length. Bound
// the decoded stream before the SDK parses either JSON or SSE. Preserve
// streaming, including the legacy server notification channel.
function bounded(response: Response): Response {
    if (!response.body) return response;
    let size = 0;
    const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
            size += chunk.byteLength;
            if (size > MAX_PAGE_BYTES) throw new Error('MCP response too large.');
            controller.enqueue(chunk);
        },
    }));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** Header names, fixed values and token schemes are never taken from an install request. */
export function catalogHeaders(endpoint: URL, apiKey?: string): Record<string, string> {
    const entry = REMOTE_CATALOG.find(e => !e.selfHosted && new URL(e.url).href === endpoint.href);
    if (!apiKey) return { ...entry?.publicHeaders };
    if (entry?.auth.style === 'header' && entry.auth.header) {
        return { [entry.auth.header]: (entry.auth.prefix || '') + apiKey };
    }
    return { Authorization: 'Bearer ' + apiKey };
}

/** Pin every method, including the SDK's legacy GET, to the reviewed URL. */
export function pinnedFetch(endpoint: URL, signal?: AbortSignal): FetchLike {
    return async (input, init) => {
        const url = new URL(input);
        if (url.href !== endpoint.href) throw new Error('MCP request outside the configured endpoint.');
        const signals = [signal, init?.signal, AbortSignal.timeout(60_000)].filter((s): s is AbortSignal => !!s);
        const response = await guard.safeFetch(url, { ...init, signal: AbortSignal.any(signals), redirect: 'error' });
        return bounded(response);
    };
}

/** A server administrator can also connect to their own internal endpoint.
 * Keep that existing permission separate from the public-only org transport.
 * Reject redirects before sending any credentials and cap response size. */
export function serverTransport(address: string, credentials: { AUTHORIZATION?: string; API_KEY?: string }) {
    const endpoint = new URL(address);
    if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash) {
        throw new Error('Invalid MCP server address.');
    }
    const headers = credentials.AUTHORIZATION ? { Authorization: credentials.AUTHORIZATION } : catalogHeaders(endpoint, credentials.API_KEY);
    const vendor = REMOTE_CATALOG.some(e => !e.selfHosted && new URL(e.url).href === endpoint.href);
    const internalFetch: FetchLike = async (input, init) => {
        if (new URL(input).href !== endpoint.href) throw new Error('MCP request outside the configured endpoint.');
        const deadline = AbortSignal.timeout(60_000);
        const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
        return bounded(await fetch(input, { ...init, signal, redirect: 'error' }));
    };
    return new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers, redirect: 'error' },
        onInsufficientScope: 'throw',
        fetch: vendor ? pinnedFetch(endpoint) : internalFetch,
    });
}
