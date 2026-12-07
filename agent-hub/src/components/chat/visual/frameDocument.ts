/**
 * The documents the chat puts in a visual frame, each starting with its Content-Security-Policy.
 *
 * Why a policy in the document: a srcdoc frame inherits the chat page's own policy (agent-hub/nginx.conf.template,
 * which allows images from any https host and inline script), and the policy of the frame's first <meta> is ENFORCED
 * NEXT TO it: a request must pass both. So the meta closes everything the page's policy leaves open, and because the
 * page's policy allows inline script ('unsafe-inline'), the bridge script below still runs: it carries the nonce the
 * meta names, and the meta allows nothing else.
 *
 *   show_visual (HtmlFrame)  img data: only, inline style, the nonce'd bridge script, nothing else
 *   MCP App (srcdoc)         the MCP Apps default policy without network: inline script and style of the View itself,
 *                            data:/blob: images, fonts and media; connect-src 'none'
 *   MCP App (proxy)          the same, plus the origins the View declared (the sandbox host's header holds them too)
 *
 * The policy meta is the very first thing the parser meets (after a doctype), before any markup the AI or the MCP
 * server wrote, so no script of theirs can run before it applies.
 */
import { bridgeScript } from './bridgeScript';
import { FRAME_KIT_CSS, variablesCss, type HostStyle } from './frameKit';

/** A random token for a nonce or a message channel. */
export function randomToken(): string {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

const NO_NETWORK = [
    "connect-src 'none'", "form-action 'none'", "frame-src 'none'", "child-src 'none'", "worker-src 'none'",
    "object-src 'none'", "base-uri 'none'", "manifest-src 'none'",
];

/** The policy of a show_visual frame: only data: images and the bridge script with this nonce. */
export function htmlFrameCsp(nonce: string): string {
    return [
        "default-src 'none'", 'img-src data:', "style-src 'unsafe-inline'", 'font-src data:', "media-src 'none'",
        `script-src 'nonce-${nonce}'`, ...NO_NETWORK,
    ].join('; ');
}

/** The declared network of an MCP App, applied only on the sandbox host (null: none at all). */
export interface DeclaredNetwork {
    connectDomains: string[];
    resourceDomains: string[];
}

/** The policy of an MCP App's View: its own inline code, and network only to what it declared, on the sandbox host. */
export function mcpAppCsp(network: DeclaredNetwork | null): string {
    const res = network?.resourceDomains.length ? ` ${network.resourceDomains.join(' ')}` : '';
    const connect = network?.connectDomains.length ? network.connectDomains.join(' ') : "'none'";
    return [
        "default-src 'none'", `script-src 'unsafe-inline'${res}`, `style-src 'unsafe-inline'${res}`, `img-src data: blob:${res}`,
        `font-src data:${res}`, `media-src data: blob:${res}`,
        ...NO_NETWORK.map(d => (d.startsWith('connect-src') ? `connect-src ${connect}` : d)),
    ].join('; ');
}

const escapeAttr = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

function cspMeta(policy: string): string {
    return `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(policy)}">`;
}

export interface HtmlFrameDocInput {
    /** The cleaned HTML the server stored (core/conversation/visualHtml.mts). */
    html: string;
    nonce: string;
    channel: string;
    /** Where the bridge posts: the chat's origin, or '*' when a sandbox proxy (an opaque origin) sits between. */
    targetOrigin: string;
    style: HostStyle;
}

/** The whole document of a show_visual frame. */
export function buildHtmlFrameDoc({ html, nonce, channel, targetOrigin, style }: HtmlFrameDocInput): string {
    return '<!DOCTYPE html><html><head>'
        + cspMeta(htmlFrameCsp(nonce))
        + '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        + `<style>${variablesCss(style)}\n${FRAME_KIT_CSS}</style></head><body>`
        + html
        + `<script nonce="${nonce}">${bridgeScript(channel, targetOrigin)}</script></body></html>`;
}

/** The index just after a leading `<!doctype ...>` (with whitespace before it), or 0. */
function afterDoctype(html: string): number {
    let i = 0;
    while (i < html.length && html[i].trim() === '') i++;
    if (html.slice(i, i + 9).toLowerCase() !== '<!doctype') return 0;
    const end = html.indexOf('>', i);
    return end < 0 ? 0 : end + 1;
}

/** An MCP App's View with the policy meta in front of everything it contains. */
export function buildMcpAppDoc(html: string, network: DeclaredNetwork | null): string {
    const at = afterDoctype(html);
    return html.slice(0, at) + cspMeta(mcpAppCsp(network)) + html.slice(at);
}
