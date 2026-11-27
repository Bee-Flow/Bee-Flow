import { describe, expect, it } from 'vitest';
import { matchRoute } from './matchRoute';

const ROUTES = [{ pattern: '/app/search' }, { pattern: '/app/projects/:id?' }] as const;

describe('matchRoute', () => {
    it('matches an address with a query or a fragment by its path alone', () => {
        expect(matchRoute(ROUTES, '/app/search?q=move')?.route.pattern).toBe('/app/search');
        expect(matchRoute(ROUTES, '/app/projects/p1#top')?.params).toEqual({ id: 'p1' });
        expect(matchRoute(ROUTES, '/app/searching?q=x')).toBeNull();
        // An optional segment stays optional.
        expect(matchRoute(ROUTES, '/app/projects')?.params).toEqual({});
    });
});
