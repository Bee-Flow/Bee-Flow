import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeAppModule } from './index';
import { createBridge } from './bridge';

function setup(name: string | null = 'find') {
    const post = vi.fn<(m: Record<string, unknown>) => void>();
    const bridge = createBridge(post);
    const { useQuery } = makeAppModule(bridge);
    const hook = renderHook(({ query, term }: { query: string | null; term: string }) =>
        useQuery(query, { term }, 'next'), { initialProps: { query: name, term: 'a' } });
    const answer = (id: number, rows: string[], cursor?: string) => {
        bridge.receive({ type: 'bf-reply', id, ok: true, value: { rows: rows.map(title => ({ title })), cursor, total: 3 } });
    };
    return { post, ...hook, answer, bridge };
}

describe('useQuery in app code', () => {
    it('coalesces repeated load clicks, appends the next page, and refreshes from the beginning', async () => {
        const { post, answer, rerender, result } = setup();
        expect(result.current.loading).toBe(true);
        rerender({ query: 'find', term: 'a' });
        expect(post).toHaveBeenCalledTimes(1);
        await act(async () => answer(1, ['A', 'B'], 'second'));
        expect(result.current).toMatchObject({ loading: false, total: 3, hasMore: true });
        act(() => { void result.current.loadMore(); void result.current.loadMore(); });
        expect(post).toHaveBeenCalledTimes(2);
        expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'find', args: { term: 'a', next: 'second' } }));
        expect(result.current.loadingMore).toBe(true);
        await act(async () => answer(2, ['C']));
        expect(result.current.rows.map(r => r.title)).toEqual(['A', 'B', 'C']);
        expect(result.current.hasMore).toBe(false);
        act(() => { void result.current.refresh(); });
        expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ args: { term: 'a' } }));
        await act(async () => answer(3, ['D']));
        expect(result.current.rows).toEqual([{ title: 'D' }]);
    });

    it('skips paused queries, forgets stale pages and never shows a superseded result', async () => {
        const { post, answer, result, rerender } = setup(null);
        expect(post).not.toHaveBeenCalled();
        rerender({ query: 'find', term: 'north' });
        rerender({ query: 'find', term: 'south' });
        await act(async () => answer(2, ['South']));
        await act(async () => answer(1, ['North']));
        expect(result.current.rows).toEqual([{ title: 'South' }]);
        rerender({ query: null, term: '' });
        expect(result.current).toMatchObject({ rows: [], loading: false });
        expect(post).toHaveBeenCalledTimes(2);
    });

    it('keeps already read rows on paging errors and can retry the same cursor', async () => {
        const { post, bridge, answer, result } = setup();
        await act(async () => answer(1, ['A'], 'second'));
        act(() => { void result.current.loadMore(); });
        bridge.receive({ type: 'bf-reply', id: 2, ok: false, error: { code: 'busy' } });
        await waitFor(() => expect(result.current.error?.code).toBe('busy'));
        expect(result.current.rows).toEqual([{ title: 'A' }]);
        act(() => { void result.current.loadMore(); });
        expect(post.mock.calls[2][0].args).toEqual(post.mock.calls[1][0].args);
        await act(async () => answer(3, ['B']));
        expect(result.current.error).toBeNull();
    });
});
