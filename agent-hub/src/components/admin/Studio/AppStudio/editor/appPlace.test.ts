// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { appPlacePath, placeFromRoute } from './appPlace';

// Where in an open app the person is (its view, and the Data subtab), as the Studio's own path says it,
// so a reload lands where they were: studio/apps/<id>[/<view>[/<subtab>]].
describe('the place in an open app, in the address', () => {
    it('the canvas is the app\'s own address; a view is the next segment; a Data subtab other than Tables the one after', () => {
        expect(appPlacePath('app-1', { view: 'edit', tab: null })).toBe('studio/apps/app-1');
        expect(appPlacePath('app-1', { view: 'preview', tab: null })).toBe('studio/apps/app-1');
        expect(appPlacePath('app-1', { view: 'logic', tab: 'models' })).toBe('studio/apps/app-1/logic');
        expect(appPlacePath('app-1', { view: 'data', tab: 'tables' })).toBe('studio/apps/app-1/data');
        expect(appPlacePath('app-1', { view: 'data', tab: 'models' })).toBe('studio/apps/app-1/data/models');
        expect(appPlacePath('a b', { view: 'roles', tab: null })).toBe('studio/apps/a%20b/roles');
    });

    it.each(['tables', 'sources', 'transform', 'measures', 'analysis', 'variables', 'business-rules'])('can reopen the %s data workspace', (tab) => {
        const path = appPlacePath('app-1', { view: 'data', tab });
        const [, , , view, sub] = path.split('/');
        expect(placeFromRoute(view, sub).tab ?? 'tables').toBe(tab);
    });

    it('reads the view and the subtab back, and nothing it does not know', () => {
        expect(placeFromRoute('data', 'models')).toEqual({ view: 'data', tab: 'models' });
        expect(placeFromRoute('data', null)).toEqual({ view: 'data', tab: null });
        expect(placeFromRoute('data', 'nonsense')).toEqual({ view: 'data', tab: null });
        expect(placeFromRoute('logic', 'models')).toEqual({ view: 'logic', tab: null });
        expect(placeFromRoute('tests', null)).toEqual({ view: 'tests', tab: null });
        expect(placeFromRoute('builders', null)).toEqual({ view: 'roles', tab: null });
        expect(placeFromRoute('nonsense', 'models')).toEqual({ view: null, tab: null });
        expect(placeFromRoute(null, null)).toEqual({ view: null, tab: null });
    });
});
