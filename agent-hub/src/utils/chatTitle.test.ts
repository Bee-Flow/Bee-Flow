import { describe, expect, it } from 'vitest';
import { displayChatTitle, isPlaceholderChatTitle } from './chatTitle';

const t = ((_key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : '')) as Parameters<typeof displayChatTitle>[1];

describe('displayChatTitle', () => {
    it('shows a real title as it is', () => {
        expect(displayChatTitle('  Moving plan ', t)).toBe('Moving plan');
    });

    it('never shows the store placeholder "New Chat"', () => {
        expect(displayChatTitle('New Chat', t)).toBe('Untitled chat');
        expect(displayChatTitle('new chat', t)).toBe('Untitled chat');
        expect(displayChatTitle('', t)).toBe('Untitled chat');
        expect(displayChatTitle(null, t)).toBe('Untitled chat');
    });

    it('knows which titles are placeholders', () => {
        expect(isPlaceholderChatTitle('New Chat')).toBe(true);
        expect(isPlaceholderChatTitle('Quarterly report')).toBe(false);
    });
});
