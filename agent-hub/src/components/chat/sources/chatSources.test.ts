// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { deriveChatSources, lostSourceNotices, readingCount } from './chatSources';
import type { ChatMessage } from '@/hooks/useChatEngine/types';

const user = (id: string, attachments: unknown[] = []): ChatMessage => ({ id, role: 'user', content: 'x', attachments });
const answer = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'assistant', content: 'y', ...extra });

describe('deriveChatSources', () => {
    it('a file just sent is reading, then ready once the server said what it read', () => {
        const sent = [user('u1', [{ name: 'Planning.docx', type: 'application/msword' }]), answer('a1', { isStreaming: true })];
        expect(deriveChatSources(sent, true).map(s => s.status)).toEqual(['reading']);
        expect(readingCount(deriveChatSources(sent, true))).toBe(1);
        const read = [user('u1', [{ name: 'Planning.docx', type: 'application/msword', read: { state: 'read', pages: 4 } }]), answer('a1')];
        expect(deriveChatSources(read, true)).toEqual([{ key: 'planning.docx', name: 'Planning.docx', status: 'ready', pages: 4 }]);
    });

    it('ten messages later the file is still listed', () => {
        const messages: ChatMessage[] = [user('u0', [{ name: 'Planning.docx', read: { state: 'read' } }]), answer('a0')];
        for (let i = 1; i <= 10; i++) messages.push(user(`u${i}`), answer(`a${i}`, { chatSources: [{ name: 'Planning.docx', state: 'ready' }] }));
        expect(deriveChatSources(messages, false).map(s => [s.name, s.status])).toEqual([['Planning.docx', 'ready']]);
    });

    it('the state an answer reports wins: partial, and lost when the text is gone', () => {
        const messages = [
            user('u1', [{ name: 'a.pdf', read: { state: 'read' } }, { name: 'b.pdf', read: { state: 'read' } }, { name: 'c.bin', read: { state: 'unreadable' } }]),
            answer('a1'),
            user('u2'),
            answer('a2', { chatSources: [{ name: 'a.pdf', state: 'partial' }, { name: 'b.pdf', state: 'unavailable' }, { name: 'c.bin', state: 'unavailable' }] }),
        ];
        expect(deriveChatSources(messages, false).map(s => s.status)).toEqual(['partial', 'lost', 'failed']);
    });

    it('pictures only is partly used; an image is ready and never reading; an older file without a state is ready', () => {
        const messages = [user('u1', [
            { name: 'scan.pdf', read: { state: 'pictures' } },
            { name: 'foto.png', type: 'image/png' },
            { name: 'old.txt' },
        ])];
        expect(deriveChatSources(messages, false).map(s => s.status)).toEqual(['partial', 'ready', 'ready']);
        expect(deriveChatSources(messages, true).map(s => s.status)).toEqual(['partial', 'ready', 'reading']);
    });
});

describe('lostSourceNotices', () => {
    it('only the first answer that reports a file gone gets the notice, until it is added again', () => {
        const gone = { chatSources: [{ name: 'b.pdf', state: 'unavailable' as const }] };
        const messages = [
            user('u1', [{ name: 'b.pdf', read: { state: 'read' } }]), answer('a1'),
            user('u2'), answer('a2', gone),
            user('u3'), answer('a3', gone),
            user('u4', [{ name: 'b.pdf', read: { state: 'read' } }]), answer('a4'),
            user('u5'), answer('a5', gone),
        ];
        expect([...lostSourceNotices(messages).entries()]).toEqual([['a2', ['b.pdf']], ['a5', ['b.pdf']]]);
    });
});
