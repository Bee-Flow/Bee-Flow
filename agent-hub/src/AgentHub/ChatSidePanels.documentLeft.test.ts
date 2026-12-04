import { describe, expect, it } from 'vitest';
import { documentLeftClass } from './ChatSidePanels';

describe('the document beside a chat', () => {
    it('stands first in the row (the chat, the helper, on the right) with its line and its entrance on the other side', () => {
        const cls = documentLeftClass('min-w-0 flex flex-col h-full border-l border-[var(--border-subtle)] animate-in slide-in-from-right duration-300').split(' ');
        expect(cls[0]).toBe('order-first');
        expect(cls).toContain('border-r');
        expect(cls).toContain('slide-in-from-left');
        expect(cls).not.toContain('border-l');
        expect(cls).not.toContain('slide-in-from-right');
    });
});
