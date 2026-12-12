import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecipeStep } from '@/api/studioWarehouseModels';
import { hasDraft, writeDraft } from './recipeDraft';
import { useRecipeHistory } from './useRecipeHistory';

const original: RecipeStep[] = [{ from: 'input' }];
const draft = [...original, { keep: ['amount'] }];
const latest = [...original, { keep: ['id', 'amount'] }];
const setup = (saved = original) => renderHook((s) => useRecipeHistory('historyApp', 'sales', s), { initialProps: saved });

describe('unpublished transformation steps', () => {
    afterEach(() => writeDraft('historyApp', 'sales', null));

    it('remembers a concurrent change across reloads until the owner uses the published version', () => {
        const first = setup();
        act(() => first.result.current.commit(draft, 1));
        first.unmount();
        const next = setup(latest);
        expect(next.result.current).toMatchObject({ steps: draft, conflict: true, changed: true });
        next.unmount();
        const again = setup(latest);
        expect(again.result.current.conflict).toBe(true);
        act(() => again.result.current.discard());
        expect(again.result.current).toMatchObject({ steps: latest, conflict: false, changed: false });
        expect(hasDraft('historyApp', 'sales')).toBe(false);
    });

    it('leaves no old steps to restore after a successful publish', () => {
        const edit = setup();
        act(() => edit.result.current.commit(draft, 1));
        edit.rerender(draft);
        expect(edit.result.current).toMatchObject({ changed: false, conflict: false, canUndo: false });
        expect(hasDraft('historyApp', 'sales')).toBe(false);
    });
});
