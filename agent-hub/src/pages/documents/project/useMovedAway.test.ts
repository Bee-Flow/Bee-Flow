import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { useMovedAway } from './useMovedAway';

const render = (kind: 'document' | 'notebook', home: string | null | undefined) => renderHook(
    ({ at }: { at: string | null | undefined }) => useMovedAway(kind, 'x1', 'p1', at),
    { initialProps: { at: home } },
);

beforeEach(() => window.history.replaceState(null, '', '/app/projects/p1/documents/x1'));

it('stays while the item lives in the project, or that is not known yet', () => {
    const { rerender } = render('document', undefined);
    rerender({ at: 'p1' });
    expect(window.location.pathname).toBe('/app/projects/p1/documents/x1');
});

it('takes a document that moved out to its own address, in place of the project\'s', () => {
    const { rerender } = render('document', 'p1');
    const steps = window.history.length;
    rerender({ at: null });
    expect(window.location.pathname).toBe('/app/documents/x1');
    expect(window.history.length).toBe(steps);
});

it('takes a notebook to its own address, and an item of another project to that project', () => {
    render('notebook', null);
    expect(window.location.pathname).toBe('/app/documents/notebook/x1');
    render('document', 'p2');
    expect(window.location.pathname).toBe('/app/projects/p2/documents/x1');
});
