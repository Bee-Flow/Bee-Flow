import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RecipeStep } from '@/api/studioWarehouseModels';
import { renderHookWithClient } from '@/test/render';
import { LIST, TABLE, modelApi } from '../models/modelTables.testkit';
import { useQueryEditor } from './useQueryEditor';

/** The editor's steps follow steps published elsewhere (the tidy column of the Links tab), but never over a draft. */

const FROM: RecipeStep = { from: 'tbl_raw001' };
const TIDY: RecipeStep = { derive: { email_tidy: 'upper(trim(email))' } };
const FILTER: RecipeStep = { filter: { filters: [{ field: 'amount', op: 'gte', value: 3 }] } };
const tableOf = (steps: RecipeStep[]) => TABLE({ steps: steps.map((s) => ({ kind: Object.keys(s)[0], body: s[Object.keys(s)[0]] })) });

beforeEach(() => sessionStorage.clear());

function mount() {
    const view = LIST();
    const api = modelApi(view);
    return renderHookWithClient(({ steps }: { steps: RecipeStep[] }) => useQueryEditor(api, 'app-1', view, tableOf(steps)), { initialProps: { steps: [FROM] } });
}

describe('useQueryEditor', () => {
    it('shows a step published from another tab once the table reloads', () => {
        const { result, rerender } = mount();
        rerender({ steps: [FROM, TIDY] });
        expect(result.current.steps).toEqual([FROM, TIDY]);
        expect(result.current.changed).toBe(false);
    });

    it('keeps a draft of its own when the published steps change under it', () => {
        const { result, rerender } = mount();
        act(() => result.current.insert(FILTER, 0));
        rerender({ steps: [FROM, TIDY] });
        expect(result.current.steps).toEqual([FROM, FILTER]);
    });
});
