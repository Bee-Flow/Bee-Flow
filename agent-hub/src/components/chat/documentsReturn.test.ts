import { beforeEach, describe, expect, it } from 'vitest';
import { forgetDocumentsReturn, leaveToDocuments, rememberDocumentsReturn } from './documentsReturn';

describe('closing a file opened by Edit in Documents', () => {
    beforeEach(() => { window.history.replaceState(null, '', '/app/documents?tab=files'); });

    it('goes back to Documents while nothing was said in the chat', () => {
        rememberDocumentsReturn('/app/d/c1');
        window.history.pushState(null, '', '/app/d/c1');
        expect(leaveToDocuments([{ role: 'assistant' }])).toBe(true);
        expect(window.location.pathname + window.location.search).toBe('/app/documents?tab=files');
    });

    it('stays in the chat once the person said something', () => {
        rememberDocumentsReturn('/app/d/c2');
        window.history.pushState(null, '', '/app/d/c2');
        expect(leaveToDocuments([{ role: 'user' }])).toBe(false);
        expect(window.location.pathname).toBe('/app/d/c2');
    });

    it('does nothing in another chat, or twice', () => {
        rememberDocumentsReturn('/app/d/c3');
        window.history.pushState(null, '', '/app/d/other');
        expect(leaveToDocuments([])).toBe(false);
        expect(leaveToDocuments([])).toBe(false);
        expect(window.location.pathname).toBe('/app/d/other');
    });

    it('does not go back when the panel hands the file to Studio or a project', () => {
        rememberDocumentsReturn('/app/d/c4');
        window.history.pushState(null, '', '/app/d/c4');
        forgetDocumentsReturn();
        expect(leaveToDocuments([])).toBe(false);
        expect(window.location.pathname).toBe('/app/d/c4');
    });
});
