/**
 * What a visual frame may say to the chat (./frameMessages.ts): anything off the channel, off the shape or too large
 * is dropped.
 */
import { describe, expect, it } from 'vitest';
import {
    declaredNetworkOf, MAX_FRAME_HEIGHT, MAX_FRAME_MESSAGE_CHARS, parseBridgeMessage, parseViewMessage, viewMessageText,
} from './frameMessages';

const CH = 'chan';

describe('the show_visual bridge messages', () => {
    it('reads a size, capped at the tallest frame', () => {
        expect(parseBridgeMessage({ bf: CH, type: 'size', height: 300.2 }, CH)).toEqual({ type: 'size', height: 301 });
        expect(parseBridgeMessage({ bf: CH, type: 'size', height: 1e9 }, CH)).toEqual({ type: 'size', height: MAX_FRAME_HEIGHT });
    });

    it('reads an action with a flat context and an optional message', () => {
        expect(parseBridgeMessage({ bf: CH, type: 'action', name: 'pick_plan', context: { plan: 'pro', seats: 3, yearly: true }, message: ' Pro please ' }, CH))
            .toEqual({ type: 'action', name: 'pick_plan', context: { plan: 'pro', seats: 3, yearly: true }, message: 'Pro please' });
    });

    it.each([
        ['another channel', { bf: 'other', type: 'size', height: 10 }],
        ['no channel', { type: 'size', height: 10 }],
        ['not an object', 'size'],
        ['an unknown type', { bf: CH, type: 'navigate', href: 'https://x.example' }],
        ['a negative height', { bf: CH, type: 'size', height: -1 }],
        ['a height that is not a number', { bf: CH, type: 'size', height: '100' }],
        ['an action name that is not an identifier', { bf: CH, type: 'action', name: 'drop table; --' }],
        ['a nested context', { bf: CH, type: 'action', name: 'go', context: { deep: { a: 1 } } }],
        ['a context that is a list', { bf: CH, type: 'action', name: 'go', context: [1, 2] }],
        ['a link that is not text', { bf: CH, type: 'link', href: 42 }],
        ['a message that is too large', { bf: CH, type: 'action', name: 'go', context: {}, message: 'x'.repeat(MAX_FRAME_MESSAGE_CHARS) }],
    ])('drops %s', (_label, data) => {
        expect(parseBridgeMessage(data, CH)).toBeNull();
    });

    it('leaves out context keys that could reach a prototype', () => {
        const m = parseBridgeMessage({ bf: CH, type: 'action', name: 'go', context: JSON.parse('{"__proto__": "x", "ok": 1}') }, CH);
        expect(m).toEqual({ type: 'action', name: 'go', context: { ok: 1 } });
    });
});

describe('the MCP Apps View messages', () => {
    it('tells requests from notifications', () => {
        expect(parseViewMessage({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { a: 1 } }))
            .toEqual({ kind: 'request', id: 1, method: 'ui/initialize', params: { a: 1 } });
        expect(parseViewMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized' }))
            .toEqual({ kind: 'notification', method: 'ui/notifications/initialized', params: {} });
    });

    it.each([
        ['a response', { jsonrpc: '2.0', id: 1, result: {} }],
        ['another protocol version', { jsonrpc: '1.0', id: 1, method: 'ping' }],
        ['params that are a list', { jsonrpc: '2.0', id: 1, method: 'ping', params: [] }],
        ['an id that is an object', { jsonrpc: '2.0', id: { x: 1 }, method: 'ping' }],
        ['a huge message', { jsonrpc: '2.0', id: 1, method: 'ui/message', params: { t: 'x'.repeat(MAX_FRAME_MESSAGE_CHARS) } }],
    ])('drops %s', (_label, data) => {
        expect(parseViewMessage(data)).toBeNull();
    });

    it('reads the text of ui/message, and only a user message', () => {
        expect(viewMessageText({ role: 'user', content: [{ type: 'text', text: 'Book it' }, { type: 'image', data: 'x' }] })).toBe('Book it');
        expect(viewMessageText({ role: 'assistant', content: [{ type: 'text', text: 'x' }] })).toBeNull();
        expect(viewMessageText({ content: [] })).toBeNull();
    });

    it('keeps only well-formed declared origins', () => {
        const net = declaredNetworkOf({
            '@metadata': { extensions: { beeflow_mcp_app: {
                connectDomains: ['https://api.example.com', 'wss://live.example.com', 'http://plain.example.com', 'https://api.example.com/path', 'https://*.cdn.example.com'],
                resourceDomains: ['https://img.example.com', 'wss://no.example.com', "https://x.example.com; script-src *"],
            } } },
        });
        expect(net.connectDomains).toEqual(['https://api.example.com', 'wss://live.example.com', 'https://*.cdn.example.com']);
        expect(net.resourceDomains).toEqual(['https://img.example.com']);
        expect(declaredNetworkOf({})).toEqual({ connectDomains: [], resourceDomains: [] });
    });
});
