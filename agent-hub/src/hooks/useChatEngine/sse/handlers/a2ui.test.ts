// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { a2uiHandlers } from './a2ui';
import type { ChatMessage, SseDispatchContext, SseDispatchIds } from '../../types';

function run(messages: ChatMessage[], data: Record<string, unknown>): ChatMessage[] {
    let state = messages;
    const ctx = { setMessages: (fn: (prev: ChatMessage[]) => ChatMessage[]) => { state = fn(state); } } as unknown as SseDispatchContext;
    a2uiHandlers.a2ui(ctx, data, { assistantMsgId: 'a1' } as SseDispatchIds);
    return state;
}

const create = { version: '1.0', createSurface: { surfaceId: 's1', catalogId: 'basic' } };
const update = { version: '1.0', updateDataModel: { surfaceId: 's1', path: '/n', value: 2 } };

describe('the a2ui event', () => {
    it('appends the messages to the answer being written, in order', () => {
        const start: ChatMessage[] = [{ id: 'u1', role: 'user', content: 'q' }, { id: 'a1', role: 'assistant', content: '', isStreaming: true }];
        const once = run(start, { messages: [create] });
        expect(once[1].a2ui).toEqual([create]);
        const twice = run(once, { messages: [update] });
        expect(twice[1].a2ui).toEqual([create, update]);
        expect(twice[0]).toBe(start[0]);
    });

    it('ignores an event without messages', () => {
        const start: ChatMessage[] = [{ id: 'a1', role: 'assistant', content: '' }];
        expect(run(start, {})).toBe(start);
        expect(run(start, { messages: 'nope' })).toBe(start);
    });
});
