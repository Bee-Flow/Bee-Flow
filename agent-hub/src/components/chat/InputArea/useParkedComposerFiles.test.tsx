import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parkComposerFiles, takeComposerFiles } from '../composerHandoff';
import { OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';
import useParkedComposerFiles from './useParkedComposerFiles';

/** A file handed over by another page lands in the composer once, and the first one the panel shows opens beside it. */
describe('files handed to the next chat', () => {
    afterEach(() => { takeComposerFiles(); });

    it('attaches them once and opens the first previewable one on the right', async () => {
        const opened = vi.fn((e: Event) => e.preventDefault());
        window.addEventListener(OPEN_FILE_SIDE_EVENT, opened);
        parkComposerFiles([new File(['x'], 'notes.txt', { type: 'text/plain' }), new File(['x'], 'Plan.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })]);
        const setAttachments = vi.fn();
        const textareaRef = { current: document.createElement('textarea') };
        document.body.appendChild(textareaRef.current);
        const { rerender } = renderHook(() => useParkedComposerFiles({ enabled: true, setAttachments, focus: () => textareaRef.current.focus() }));
        await waitFor(() => expect(setAttachments).toHaveBeenCalledTimes(1));
        const added = (setAttachments.mock.calls[0]?.[0] as (prev: unknown[]) => Array<{ name: string }>)([]);
        expect(added.map((a) => a.name)).toEqual(['notes.txt', 'Plan.docx']);
        await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
        expect((opened.mock.calls[0]?.[0] as CustomEvent<{ name: string; local?: Blob }>).detail).toMatchObject({ name: 'Plan.docx' });
        expect(textareaRef.current).toHaveFocus();
        rerender();
        expect(takeComposerFiles()).toBeNull();
        window.removeEventListener(OPEN_FILE_SIDE_EVENT, opened);
        textareaRef.current.remove();
    });

    it('leaves them for another composer where this one takes no files (incognito, a team chat)', () => {
        parkComposerFiles([new File(['x'], 'Plan.docx')]);
        const setAttachments = vi.fn();
        renderHook(() => useParkedComposerFiles({ enabled: false, setAttachments, focus: vi.fn() }));
        expect(setAttachments).not.toHaveBeenCalled();
        expect(takeComposerFiles()?.map((f) => f.name)).toEqual(['Plan.docx']);
    });
});
