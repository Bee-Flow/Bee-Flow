import { describe, expect, it } from 'vitest';

import { dispatchSSEEvent } from '../dispatch';
import type { ChatMessage, SseDispatchContext, SseDispatchIds, SseEventData } from '../../types';

/**
 * A call the model is still writing shows as a step at once (`tool_pending`, the name only); when the call runs,
 * that same row becomes the running step. A row that never ran does not outlive the turn.
 */
const ID = 'assistant-1';

function harness() {
    let messages: ChatMessage[] = [{ id: ID, role: 'assistant', content: 'text', isStreaming: true }];
    const setMessages = (fn: unknown) => {
        messages = (fn as (prev: ChatMessage[]) => ChatMessage[])(messages);
    };
    const ctx = { setMessages, onGammaPreviewRef: { current: undefined } } as unknown as SseDispatchContext;
    const ids = {
        assistantMsgId: ID, userMsgId: 'user-1', activeIdRef: { current: ID }, flusher: { flushNow: () => {} },
    } as unknown as SseDispatchIds;
    return {
        send: (event: string, data: SseEventData) => dispatchSSEEvent(ctx, event, data, ids),
        get history() { return messages[0].toolHistory || []; },
    };
}

describe('a tool call the model is still writing', () => {
    it('gets a row at once, and tool_start turns that row into the running step', () => {
        const h = harness();
        h.send('tool_pending', { name: 'create_word_document' });
        expect(h.history.map(t => [t.name, t.status])).toEqual([['create_word_document', 'preparing']]);

        h.send('tool_start', { name: 'create_word_document', args: { title: 'Plan' } });
        expect(h.history).toHaveLength(1);
        expect(h.history[0]).toMatchObject({ name: 'create_word_document', status: 'running', args: { title: 'Plan' } });
    });

    it('is not added twice for the same tool (a retried stream announces it again)', () => {
        const h = harness();
        h.send('tool_pending', { name: 'office_edit' });
        h.send('tool_pending', { name: 'office_edit' });
        expect(h.history).toHaveLength(1);
    });

    it('leaves a call of another tool its own row', () => {
        const h = harness();
        h.send('tool_pending', { name: 'office_edit' });
        h.send('tool_start', { name: 'agent_search', args: { query: 'q' } });
        expect(h.history.map(t => [t.name, t.status])).toEqual([['office_edit', 'preparing'], ['agent_search', 'running']]);
    });

    it('goes when the call turned out unusable', () => {
        const h = harness();
        h.send('tool_start', { name: 'office_edit', args: {} });
        h.send('tool_end', { name: 'office_edit', result: 'ok' });
        h.send('tool_pending', { name: 'office_edit' });
        h.send('tool_pending_clear', { name: 'office_edit' });
        expect(h.history.map(t => t.status)).toEqual(['done']);
    });

    it('does not outlive the turn', () => {
        const h = harness();
        h.send('tool_pending', { name: 'office_edit' });
        h.send('done', {});
        expect(h.history).toEqual([]);
    });
});

describe('tool_end', () => {
    it('keeps the facts the server sends with a finished step on its row', () => {
        const h = harness();
        h.send('tool_start', { name: 'agent_search', args: { query: 'q' } });
        const sources = [{ title: 'One', url: 'https://one.example/a' }];
        h.send('tool_end', { name: 'agent_search', result: '# Search Results', effect: 'reads', sources, summary: { items: ['a'], total: 3 } } as unknown as SseEventData);
        expect(h.history[0]).toMatchObject({ status: 'done', effect: 'reads', sources, summary: { items: ['a'], total: 3 } });
    });
});
