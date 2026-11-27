// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dispatchSSEEvent } from '../dispatch';
import { asChatSources, withBasedOn } from './attachments';
import type { ChatMessage, SseDispatchContext, SseDispatchIds, SseEventData } from '../../types';

const noop = () => {};
const ids: SseDispatchIds = {
    assistantMsgId: 'a',
    userMsgId: 'u',
    activeIdRef: { current: 'a' },
    contentRef: { current: '' },
    flusher: { schedule: noop, flushNow: noop, cancel: noop },
    workRef: { current: null },
};

function harness(initial: ChatMessage[]) {
    let messages = initial;
    const ctx = {
        setMessages: (next: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => { messages = typeof next === 'function' ? next(messages) : next; },
        tRef: { current: (key: string | undefined) => key ?? '' },
    } as unknown as SseDispatchContext;
    return {
        send: (event: string, data: Record<string, unknown>) => dispatchSSEEvent(ctx, event, data as SseEventData, ids),
        get: (id: string) => messages.find(m => m.id === id),
    };
}

describe('the files an answer is based on', () => {
    it('chat_sources puts the earlier files on the answer, the usable ones under Based on', () => {
        const h = harness([{ id: 'u', role: 'user', content: 'en nu?' }, { id: 'a', role: 'assistant', content: '' }]);
        h.send('chat_sources', { files: [
            { name: 'Planning.docx', state: 'ready' },
            { name: 'Oud.pdf', state: 'unavailable' },
            { name: 'Lang.pdf', state: 'partial' },
            { name: 'x', state: 'weird' },
        ] });
        expect(h.get('a')?.chatSources).toEqual([
            { name: 'Planning.docx', state: 'ready' },
            { name: 'Oud.pdf', state: 'unavailable' },
            { name: 'Lang.pdf', state: 'partial' },
        ]);
        expect(h.get('a')?.basedOn).toEqual(['Planning.docx', 'Lang.pdf']);
    });

    it('attachments_read adds the files of this turn that could be read, not pictures or unreadable files', () => {
        const h = harness([
            { id: 'u', role: 'user', content: 'kijk', attachments: [
                { name: 'Begroting.xlsx', type: 'application/vnd.ms-excel' },
                { name: 'foto.png', type: 'image/png' },
                { name: 'kapot.bin', type: 'application/octet-stream' },
            ] },
            { id: 'a', role: 'assistant', content: '', basedOn: ['Planning.docx'] },
        ]);
        h.send('attachments_read', { files: [
            { name: 'Begroting.xlsx', read: { state: 'read' } },
            { name: 'foto.png' },
            { name: 'kapot.bin', read: { state: 'unreadable' } },
        ] });
        expect(h.get('a')?.basedOn).toEqual(['Planning.docx', 'Begroting.xlsx']);
        expect((h.get('u')?.attachments?.[0] as { read?: unknown }).read).toEqual({ state: 'read' });
    });

    it('a name is listed once, whatever its case', () => {
        expect(withBasedOn(['Plan.pdf'], ['plan.PDF', 'b.txt'])).toEqual(['Plan.pdf', 'b.txt']);
        expect(asChatSources([null, 'x', { name: '', state: 'ready' }])).toEqual([]);
    });
});
