import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { useAddFiles } from './useAddFiles';

/** Each time files went in, the list is told (it then puts them in their place even with the pointer over it). */
describe('useAddFiles', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('counts the times files went in, not the times nothing did', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ document: { id: 'k', name: 'Plan.pdf', docType: 'file' } }), { status: 201, headers: { 'Content-Type': 'application/json' } })));
        const { result } = renderHook(() => useAddFiles(), { wrapper: queryWrapper() });
        expect(result.current.done).toBe(0);
        await act(async () => { await result.current.add([new File(['%PDF'], 'Plan.pdf')]); });
        expect(result.current.done).toBe(1);
        await act(async () => { await result.current.add([]); });
        expect(result.current.done).toBe(1);
    });

    it('a new version with the very bytes it already has says which version it is, and stays until it is closed', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ document: { id: 'logo', name: 'logo.png' }, file: { version: 3, added: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
        const toasts: Array<{ message: string; duration: number }> = [];
        const listen = (e: Event) => toasts.push((e as CustomEvent).detail.item);
        window.addEventListener('beeflow:toast', listen);
        try {
            const { result } = renderHook(() => useAddFiles({ sameName: () => ({ id: 'logo', name: 'logo.png' }) }), { wrapper: queryWrapper() });
            let adding: Promise<number> | undefined;
            act(() => { adding = result.current.add([new File(['png'], 'logo.png')]); });
            await vi.waitFor(() => expect(result.current.question).not.toBeNull());
            const question = result.current.question as { props: { onAnswer: (a: string) => void } };
            await act(async () => { question.props.onAnswer('version'); await adding; });
            expect(toasts.map((t) => [t.message, t.duration])).toEqual([['"logo.png" already is exactly this file, version 3: no new version was added.', 0]]);
        } finally {
            window.removeEventListener('beeflow:toast', listen);
        }
    });
});
