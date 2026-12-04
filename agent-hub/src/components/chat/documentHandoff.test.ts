import { describe, expect, it, vi } from 'vitest';
import { editDocumentInChat, onDocumentHandoff, onDocumentHandoffProject, takeDocumentHandoff } from './documentHandoff';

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

    it('a document of a project hands its project to the new chat; one outside a project hands none', () => {
        const adopt = vi.fn();
        const stop = onDocumentHandoffProject(adopt);
        editDocumentInChat('doc-3', 'p1');
        editDocumentInChat('doc-4');
        stop();
        takeDocumentHandoff();
        expect(adopt.mock.calls).toEqual([['p1']]);
    });
});
