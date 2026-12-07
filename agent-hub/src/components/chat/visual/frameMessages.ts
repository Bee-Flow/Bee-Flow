/**
 * What a visual frame may say to the chat, checked before anything happens. A frame's messages are untrusted input:
 * the caller (./VisualFrame.tsx) has already checked that the message comes from that frame's own window; this
 * module checks the shape and the size. Anything else is dropped without a word.
 *
 *   show_visual bridge (./bridgeScript.ts)   size | link | action, carrying the frame's channel token
 *   MCP Apps View (JSON-RPC 2.0)             requests and notifications of the MCP Apps bridge (./McpAppFrame.tsx)
 */
import { isA2uiIdentifier } from '@shared/a2ui/index.mjs';

/** The largest message a frame may send, as JSON characters. */
export const MAX_FRAME_MESSAGE_CHARS = 64_000;
/** The tallest a frame grows (px); taller content scrolls inside it. */
export const MAX_FRAME_HEIGHT = 2400;
const MAX_CONTEXT_KEYS = 40;
const MAX_TEXT = 2000;

type ContextValue = string | number | boolean | null;

export type BridgeMessage =
    | { type: 'size'; height: number }
    | { type: 'link'; href: string }
    | { type: 'action'; name: string; context: Record<string, ContextValue>; message?: string };

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The message's size in JSON characters, or Infinity when it cannot be measured. */
function jsonChars(value: unknown): number {
    try {
        return JSON.stringify(value)?.length ?? Infinity;
    } catch {
        return Infinity;
    }
}

function contextOf(raw: unknown): Record<string, ContextValue> | null {
    if (!isRecord(raw)) return null;
    const keys = Object.keys(raw);
    if (keys.length > MAX_CONTEXT_KEYS) return null;
    const out: Record<string, ContextValue> = {};
    for (const key of keys) {
        if (!key || key.length > 64 || key.startsWith('@') || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        const v = raw[key];
        if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[key] = v;
        else if (typeof v === 'string') out[key] = v.slice(0, MAX_TEXT);
        else return null;
    }
    return out;
}

function sizeMessage(data: Record<string, unknown>): BridgeMessage | null {
    return typeof data.height === 'number' && Number.isFinite(data.height) && data.height >= 0
        ? { type: 'size', height: Math.min(Math.ceil(data.height), MAX_FRAME_HEIGHT) }
        : null;
}

function actionMessage(data: Record<string, unknown>): BridgeMessage | null {
    if (typeof data.name !== 'string' || !isA2uiIdentifier(data.name.trim())) return null;
    const context = contextOf(data.context ?? {});
    if (!context) return null;
    const out: BridgeMessage = { type: 'action', name: data.name.trim(), context };
    if (typeof data.message === 'string' && data.message.trim()) out.message = data.message.trim().slice(0, MAX_TEXT);
    return out;
}

/** A message of the show_visual bridge on `channel`, or null. */
export function parseBridgeMessage(data: unknown, channel: string): BridgeMessage | null {
    if (!isRecord(data) || data.bf !== channel || jsonChars(data) > MAX_FRAME_MESSAGE_CHARS) return null;
    if (data.type === 'size') return sizeMessage(data);
    if (data.type === 'link') return typeof data.href === 'string' && data.href.length <= 4096 ? { type: 'link', href: data.href } : null;
    return data.type === 'action' ? actionMessage(data) : null;
}

// ── MCP Apps (JSON-RPC 2.0 over postMessage) ────────────────────────────────

export type JsonRpcId = string | number;

export type ViewMessage =
    | { kind: 'request'; id: JsonRpcId; method: string; params: Record<string, unknown> }
    | { kind: 'notification'; method: string; params: Record<string, unknown> };

/** A JSON-RPC request or notification of an MCP Apps View, or null (responses and anything else are ignored). */
export function parseViewMessage(data: unknown): ViewMessage | null {
    if (!isRecord(data) || data.jsonrpc !== '2.0' || typeof data.method !== 'string') return null;
    if (data.method.length === 0 || data.method.length > 100 || jsonChars(data) > MAX_FRAME_MESSAGE_CHARS) return null;
    const params = data.params === undefined ? {} : data.params;
    if (!isRecord(params)) return null;
    if (data.id === undefined) return { kind: 'notification', method: data.method, params };
    const id = data.id;
    if (!(typeof id === 'string' && id.length <= 200) && !(typeof id === 'number' && Number.isFinite(id))) return null;
    return { kind: 'request', id, method: data.method, params };
}

/** The text of a `ui/message` request (its text content parts, joined), or null. */
export function viewMessageText(params: Record<string, unknown>): string | null {
    if (params.role !== undefined && params.role !== 'user') return null;
    const content = Array.isArray(params.content) ? params.content : [params.content];
    const parts = content
        .filter((c): c is { type: 'text'; text: string } => isRecord(c) && c.type === 'text' && typeof c.text === 'string')
        .map(c => c.text.trim())
        .filter(Boolean);
    const text = parts.join('\n').slice(0, MAX_TEXT);
    return text || null;
}

/** The declared network on an McpApp component (`@metadata.extensions.beeflow_mcp_app`), validated again here. */
export function declaredNetworkOf(component: Record<string, unknown>): { connectDomains: string[]; resourceDomains: string[] } {
    const meta = component['@metadata'];
    const ext = isRecord(meta) && isRecord(meta.extensions) ? meta.extensions.beeflow_mcp_app : undefined;
    const list = (v: unknown, protocols: string[]) => (Array.isArray(v) ? v : [])
        .filter((d): d is string => typeof d === 'string' && isOriginPattern(d, protocols))
        .slice(0, 16);
    return {
        connectDomains: isRecord(ext) ? list(ext.connectDomains, ['https:', 'wss:']) : [],
        resourceDomains: isRecord(ext) ? list(ext.resourceDomains, ['https:']) : [],
    };
}

/** `https://host[:port]` or `https://*.host` (the server's rule, core/conversation/mcpAppHost.mts cspOrigin). */
function isOriginPattern(value: string, protocols: string[]): boolean {
    if (value.length > 253) return false;
    const probe = value.replace('://*.', '://wildcard.');
    try {
        const url = new URL(probe);
        if (!protocols.includes(url.protocol) || !url.hostname.includes('.') || url.hostname.includes('*')) return false;
        return url.origin === probe && !url.username;
    } catch {
        return false;
    }
}
