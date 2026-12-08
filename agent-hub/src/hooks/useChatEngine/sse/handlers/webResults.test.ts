// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { webResultsHandlers } from './webResults';
import type { ChatMessage, SseDispatchContext, SseDispatchIds } from '../../types';

function run(messages: ChatMessage[], data: Record<string, unknown>): ChatMessage[] {
    let state = messages;
    const ctx = { setMessages: (fn: (prev: ChatMessage[]) => ChatMessage[]) => { state = fn(state); } } as unknown as SseDispatchContext;
    webResultsHandlers.web_results(ctx, data, { assistantMsgId: 'a1' } as SseDispatchIds);
    return state;
}

const search = (query: string) => ({ query, mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z', sources: [{ url: 'https://a.nl/', title: 'A', host: 'a.nl' }] });

describe('the web_results event', () => {
    it('appends the card to the answer being written only, in order', () => {
        const start: ChatMessage[] = [{ id: 'u1', role: 'user', content: 'q' }, { id: 'a1', role: 'assistant', content: '', isStreaming: true }];
        const once = run(start, { search: search('one') });
        expect(once[1].webSearches).toEqual([search('one')]);
        const twice = run(once, { search: search('two') });
        expect(twice[1].webSearches).toEqual([search('one'), search('two')]);
        expect(twice[0]).toBe(start[0]);
        expect(twice[0].webSearches).toBeUndefined();
    });

    it('ignores a malformed payload', () => {
        const start: ChatMessage[] = [{ id: 'a1', role: 'assistant', content: '' }];
        expect(run(start, {})).toBe(start);
        expect(run(start, { search: 'nope' })).toBe(start);
        expect(run(start, { search: { query: 'q', sources: [] } })).toBe(start);
    });
});
