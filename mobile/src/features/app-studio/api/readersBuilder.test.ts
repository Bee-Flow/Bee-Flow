/**
 * The builder's snapshot and events through the allow-list, plus the
 * lockstep with the server: every `send('<event>'` in the builder route must
 * have a reader here, and every reader must name an event the server still
 * sends. The server file is read as text (it imports the database pool).
 */

import fs from 'node:fs';
import path from 'node:path';

import { BUILDER_EVENT_TYPES, readBuilderEvent, readBuilderSession } from './readersBuilder';

// The route and the use case it hands the turn to (server/usecases/ai/appStudioBuilder).
const BUILDER_DIRS = ['routes', 'usecases'].map((layer) => path.resolve(__dirname, `../../../../../server/${layer}/ai/appStudioBuilder`));

function serverEventNames(): string[] {
    const names = new Set<string>();
    for (const [dir, file] of BUILDER_DIRS.flatMap((dir) => fs.readdirSync(dir).map((f) => [dir, f] as const))) {
        if (!(file.endsWith('.js') || file.endsWith('.mts')) || file.includes('.test.')) continue;
        const source = fs.readFileSync(path.join(dir, file), 'utf8');
        for (const m of source.matchAll(/\bsend\(\s*'([a-z_]+)'/g)) names.add(m[1] as string);
    }
    return [...names].sort();
}

describe('builder events lockstep (server/routes/ai/appStudioBuilder)', () => {
    const emitted = serverEventNames();

    it('finds enough events to be meaningful', () => {
        expect(emitted.length).toBeGreaterThan(15);
    });

    it('reads every event the server sends', () => {
        expect(emitted.filter((e) => !(BUILDER_EVENT_TYPES as string[]).includes(e))).toEqual([]);
    });

    it('reads no event the server stopped sending', () => {
        expect(BUILDER_EVENT_TYPES.filter((e) => !emitted.includes(e))).toEqual([]);
    });
});

describe('readBuilderEvent', () => {
    it('reads the model queue status without carrying over provider details', () => {
        expect(readBuilderEvent('model_queue', { waiting: true, modelId: 'private' }))
            .toEqual({ type: 'model_queue', waiting: true });
        expect(readBuilderEvent('model_queue', { waiting: false }))
            .toEqual({ type: 'model_queue', waiting: false });
    });

    it('types a known event and drops unknown fields', () => {
        expect(readBuilderEvent('tool_call', {
            name: 'app_add_screen', label: 'Add screen', ok: true, summary: 'Added Home',
            added: [{ id: 's1', type: 'screen', label: 'Home' }], arguments: '{}', result: '{}',
        })).toEqual({
            type: 'tool_call', name: 'app_add_screen', label: 'Add screen', ok: true, summary: 'Added Home',
            added: [{ id: 's1', type: 'screen', label: 'Home' }], error: null, hint: null,
        });
    });

    it('reads a call of a tool it has never heard of (a registry tool added on the server) like any other', () => {
        expect(readBuilderEvent('tool_call', { name: 'app_zz_registry_tool', ok: true, summary: '' })).toEqual({
            type: 'tool_call', name: 'app_zz_registry_tool', label: null, ok: true, summary: '', added: [], error: null, hint: null,
        });
    });

    it('reads the proposal result without carrying over the proposed content', () => {
        expect(readBuilderEvent('proposal_status', {
            edits: [{ name: 'app_set_shell', index: 2, arguments: '{}' }],
            reason: 'Rejected', clearReply: true, draft: {},
        })).toEqual({
            type: 'proposal_status', edits: [{ name: 'app_set_shell', index: 2 }], reason: 'Rejected', clearReply: true,
        });
    });

    it('reads the context estimates without forwarding message content or retired private events', () => {
        const counters = {
            iter: 2, estimatedInput: 4637, inputLimit: 6062, window: 8192, maxOutput: 3063,
            offered: 18, available: 51, removedHistory: 5, removedRounds: 1,
        };
        expect(readBuilderEvent('context_window', { ...counters, messages: ['private'] }))
            .toEqual({ type: 'context_window', ...counters });
        for (const event of ['thinking_start', 'thinking', 'thinking_stop']) {
            expect(readBuilderEvent(event, { delta: 'private' })).toEqual({ type: 'unknown', event, data: null });
        }
    });

    it('reads only the counters from a data turn receipt', () => {
        const counters = { inputTokens: 56, outputTokens: 14, cachedTokens: 33, toolCalls: 2, ms: 3100 };
        expect(readBuilderEvent('receipt', { ...counters, messages: [] })).toEqual({ type: 'receipt', ...counters });
    });

    it('tells the plan artifact from the checklist', () => {
        expect(readBuilderEvent('plan', { planId: 'p1', plan: { phases: [] } })).toEqual({
            type: 'plan', planId: 'p1', plan: { phases: [] }, todos: null,
        });
        expect(readBuilderEvent('plan', { todos: [{ text: 'Tables', done: true }] })).toEqual({
            type: 'plan', planId: null, plan: null, todos: [{ text: 'Tables', done: true }],
        });
    });

    it('reads a draft and an error', () => {
        expect(readBuilderEvent('draft', { appId: 'a', definition: { screens: [] }, version: 7 })).toEqual({
            type: 'draft', appId: 'a', definition: { screens: [] }, version: 7,
        });
        expect(readBuilderEvent('error', { message: 'Slow down', code: 'rate_limited' })).toEqual({
            type: 'error', message: 'Slow down', code: 'rate_limited',
        });
    });

    it('passes an unknown event through as unknown rather than dropping it', () => {
        expect(readBuilderEvent('brand_new', { x: 1 })).toEqual({ type: 'unknown', event: 'brand_new', data: { x: 1 } });
        expect(readBuilderEvent('toString', {})).toMatchObject({ type: 'unknown' });
    });
});

describe('readBuilderSession', () => {
    it('reads the snapshot and defaults the plan-first keys', () => {
        const session = readBuilderSession({
            snapshot: {
                sessionId: 's1', appId: 'a', version: 3, lastTier: 'fast',
                messages: [{ role: 'user', content: 'Make a CRM' }, { role: 'system', content: 'x' }],
                todos: [{ text: 'Screens', done: false }],
            },
        });
        expect(session).toMatchObject({
            sessionId: 's1', version: 3, lastTier: 'fast', pendingPlan: null, approvedPlan: null, continueToken: null,
        });
        expect(session?.messages).toEqual([
            { role: 'user', content: 'Make a CRM' },
            { role: 'assistant', content: 'x' },
        ]);
        expect(readBuilderSession({})).toBeNull();
    });
});
