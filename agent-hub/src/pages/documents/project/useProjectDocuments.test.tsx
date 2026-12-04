import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper, testQueryClient } from '@/test/queryWrapper';
import { projectKeys } from '@/api/queries/projects';
import { useProjectFiles } from './useProjectDocuments';

/** Files added straight into a project: the project's own list shows what went in, a new version of a file too. */
describe('useProjectFiles', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('a new version of a project\'s file reads the project\'s list again', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ document: { id: 'f1', name: 'Plan.docx' }, file: { version: 2, added: true } }), { status: 201, headers: { 'Content-Type': 'application/json' } })));
        const client = testQueryClient();
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        const { result } = renderHook(() => useProjectFiles('p1', [{ id: 'f1', name: 'Plan.docx', docType: 'file' }]), { wrapper: queryWrapper(client) });
        let adding: Promise<number> | undefined;
        act(() => { adding = result.current.add([new File(['PK'], 'Plan.docx')]); });
        await vi.waitFor(() => expect(result.current.question).not.toBeNull());
        const question = result.current.question as { props: { onAnswer: (a: string) => void } };
        await act(async () => { question.props.onAnswer('version'); await adding; });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: projectKeys.resources('p1') });
    });
});
