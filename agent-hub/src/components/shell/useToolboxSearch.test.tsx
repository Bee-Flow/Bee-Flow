import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useToolboxSearchHits } from './useToolboxSearch';

// The two lists the Toolbox itself shows; the hook only matches them, so the queries are stubbed.
const lists = vi.hoisted(() => ({
    apps: [
        { id: 'a1', name: 'Quote intake', description: 'Turn a PO into an invoice' },
        { id: 'a2', name: 'Invoice check' },
        { id: 'a3', name: 'Leave planner' },
    ],
    forms: [{ id: 'f1', title: 'Invoice request' }, { id: 'f2', title: 'Time off' }],
    enabled: { apps: [] as boolean[], forms: [] as boolean[] },
}));
vi.mock('@/api/queries/publishedStudioApps', () => ({
    usePublishedStudioApps: (_list: unknown, _scope: unknown, enabled: boolean) => {
        lists.enabled.apps.push(enabled);
        return { data: enabled ? lists.apps : undefined };
    },
}));
vi.mock('@/api/queries/automationForms', () => ({
    usePublishedForms: (enabled: boolean) => {
        lists.enabled.forms.push(enabled);
        return { data: enabled ? lists.forms : undefined };
    },
}));
vi.mock('../admin/Studio/AppStudio/studioAppsApi', () => ({ studioAppsApi: { listAccessible: vi.fn() } }));

describe('the Toolbox in the search', () => {
    it('finds published apps by name or description, a name that starts with the term first, and forms by title', () => {
        const { result } = renderHook(() => useToolboxSearchHits('invoice', { apps: true, forms: true }));
        expect(result.current.toolboxApps.map((h) => h.id)).toEqual(['a2', 'a1']);
        expect(result.current.forms).toEqual([{ id: 'f1', name: 'Invoice request', snippet: null }]);
    });

    it('says "searched, nothing" with an empty list, and leaves out a kind this person may not see', () => {
        const { result } = renderHook(() => useToolboxSearchHits('zebra', { apps: true, forms: false }));
        expect(result.current).toEqual({ toolboxApps: [] });
    });

    it('reads nothing without a term or without access', () => {
        lists.enabled = { apps: [], forms: [] };
        renderHook(() => useToolboxSearchHits('', { apps: true, forms: true }));
        renderHook(() => useToolboxSearchHits('invoice', null));
        expect([...lists.enabled.apps, ...lists.enabled.forms].every((on) => !on)).toBe(true);
    });
});
