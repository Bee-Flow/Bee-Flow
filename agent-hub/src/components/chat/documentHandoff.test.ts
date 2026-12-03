import { describe, expect, it, vi } from 'vitest';
import { editDocumentInChat, onDocumentHandoff, takeDocumentHandoff } from './documentHandoff';

/** "Edit" on a Bee Flow document: a new regular chat opens with the document beside it. */
describe('a document handed to a new chat', () => {
    it('opens the new chat and waits there until the chat\'s side panel takes it', () => {
        window.history.replaceState(null, '', '/app/documents');
        editDocumentInChat('doc-1');
        expect(window.location.pathname).toBe('/app');
        const open = vi.fn();
        onDocumentHandoff(open)();
        expect(open).toHaveBeenCalledWith('doc-1');
        expect(takeDocumentHandoff()).toBeNull();
    });

    it('a chat already on screen takes it at once', () => {
        const open = vi.fn();
        const stop = onDocumentHandoff(open);
        editDocumentInChat('doc-2');
        stop();
        expect(open).toHaveBeenCalledWith('doc-2');
    });
});
