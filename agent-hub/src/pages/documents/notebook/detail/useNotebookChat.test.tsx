import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { setCurrentUser } from '@/utils/scopedStorage';
import useNotebookChat from './useNotebookChat';

/** A notebook's question is stored with its answer: one that failed comes back in the notebook's own field. */

const open = () => renderHookWithClient(() => useNotebookChat({
    notebookId: 'n1', selectedTier: 'auto', editorRef: { current: null }, getDocument: () => '', getDocVersion: () => 1,
    bound: false, onDocUpdate: vi.fn(), onSourceAdded: vi.fn(),
}));

beforeEach(() => {
    sessionStorage.clear();
    setCurrentUser('me');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => (String(input instanceof Request ? input.url : input).includes('/ai/chat/notebook/stream')
        ? Response.json({ error: 'No model' }, { status: 400 }) : Response.json({ messages: [], locked: false })));
});
afterEach(() => { setCurrentUser(null); vi.restoreAllMocks(); });

describe('the notebook chat', () => {
    it('offers a question that was not answered again after a reload, once', async () => {
        const first = open();
        await waitFor(() => expect(first.result.current.historyLoading).toBe(false));
        act(() => first.result.current.send('What does the move cost?'));
        await waitFor(() => expect(first.result.current.messages.at(-1)?.isError).toBe(true));
        first.unmount();
        const second = open();
        expect(second.result.current.unsent).toBe('What does the move cost?');
        second.unmount();
        expect(open().result.current.unsent).toBe('');
    });

    it('does not offer the instruction behind an editor action', async () => {
        const first = open();
        await waitFor(() => expect(first.result.current.historyLoading).toBe(false));
        act(() => first.result.current.onEditorAIAction('shorten', 'A long sentence'));
        await waitFor(() => expect(first.result.current.messages.at(-1)?.isError).toBe(true));
        first.unmount();
        expect(open().result.current.unsent).toBe('');
    });
});
