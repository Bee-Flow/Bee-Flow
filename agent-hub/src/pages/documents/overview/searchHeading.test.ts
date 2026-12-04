import { describe, expect, it } from 'vitest';
import { searchHeading } from './DocumentsOverview';
import type { OverviewFilters } from './useOverviewFilters';
import type { Where } from './PlacesNav';

/** The line over search results: one result is one result, not "1 results". */
const t = (_key: string, fallback: string, vars: Record<string, unknown> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ''));
const f = { search: 'offerte', period: 'any' } as OverviewFilters;
const all = { place: 'all', archived: false } as Where;

describe('searchHeading', () => {
    it('says one result in the singular, more in the plural', () => {
        expect(searchHeading(1, f, all, [], t)).toBe('1 result for ‘offerte’');
        expect(searchHeading(2, f, all, [], t)).toBe('2 results for ‘offerte’');
        expect(searchHeading(1, f, { ...all, archived: true }, [], t)).toMatch(/^1 result for ‘offerte’ in /);
    });
});
