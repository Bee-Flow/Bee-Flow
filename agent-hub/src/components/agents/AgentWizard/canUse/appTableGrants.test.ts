// @vitest-environment node
/**
 * appTableGrants: the App Studio tables an agent may read (`config.tools.appTables`), on both
 * the reading side (the Knowledge card's rows) and the writing side (the app-table picker).
 */
import { describe, it, expect } from 'vitest';
import { READ } from './canUseFacts';
import { appTableGrantsOf, appTableId, appTableRows, setAppTableGrants } from './appTableGrants';
import { hasCuratedGrants, isAppKey } from './toolGrants.helpers';

describe('appTableGrantsOf', () => {
    it('reads the grants in config order and narrows what it cannot read', () => {
        const { grants, truncated } = appTableGrantsOf({
            appTables: {
                'app-1/tbl_a': { scope: 'all', columns: '*' },
                'app-1/tbl_b': { scope: 'weird', columns: 5 },
                'app-2/tbl_c': 'nonsense',
                'no-slash': { scope: 'all' },
                __proto__: { scope: 'all' },
            },
        });
        expect(truncated).toBe(0);
        expect(grants).toEqual([
            { id: 'app-1/tbl_a', appId: 'app-1', tableId: 'tbl_a', scope: 'all', columns: '*' },
            { id: 'app-1/tbl_b', appId: 'app-1', tableId: 'tbl_b', scope: 'own', columns: [] },
            { id: 'app-2/tbl_c', appId: 'app-2', tableId: 'tbl_c', scope: 'own', columns: [] },
        ]);
    });

    it('never throws and reads nothing from a missing section', () => {
        expect(appTableGrantsOf(null)).toEqual({ grants: [], truncated: 0 });
        expect(appTableGrantsOf({ appTables: [] })).toEqual({ grants: [], truncated: 0 });
    });

    it('honours the first 25, like the runtime', () => {
        const appTables = Object.fromEntries(Array.from({ length: 27 }, (_, i) => [`app-1/t${i}`, { scope: 'all', columns: '*' }]));
        const { grants, truncated } = appTableGrantsOf({ appTables });
        expect(grants).toHaveLength(25);
        expect(truncated).toBe(2);
    });
});

describe('appTableRows', () => {
    const toolsConfig = { appTables: { 'app-1/tbl_a': { scope: 'all', columns: '*' }, 'app-9/tbl_x': { scope: 'all', columns: [] } } };
    const names = { apps: [{ id: 'app-1', name: 'Pricing' }], tables: { 'app-1': [{ id: 'tbl_a', name: 'Price list' }] } };

    it('labels a row app › table, and keeps a grant whose names could not be read', () => {
        const { rows } = appTableRows({ toolsConfig, names, state: READ.OK });
        expect(rows[0]).toMatchObject({ id: 'app-1/tbl_a', name: 'Pricing › Price list', readable: true, grantsNothing: false });
        expect(rows[1]).toMatchObject({ id: 'app-9/tbl_x', name: null, readable: false, grantsNothing: true });
    });

    it('a failed read names nothing but keeps every row', () => {
        const { rows } = appTableRows({ toolsConfig, names, state: READ.ERROR });
        expect(rows.map(r => r.readable)).toEqual([false, false]);
        expect(rows).toHaveLength(2);
    });
});

describe('setAppTableGrants', () => {
    it('adds a table with every column and every row the asker may see, and leaves the rest alone', () => {
        const before = { gmail: { actions: ['gmail_search'] }, appTables: { 'app-1/tbl_a': { scope: 'own', columns: ['code'] } } };
        const out = setAppTableGrants(before, 'app-1', ['tbl_a', 'tbl_b']);
        expect(out.appTables).toEqual({
            'app-1/tbl_a': { scope: 'own', columns: ['code'] },
            'app-1/tbl_b': { scope: 'all', columns: '*' },
        });
        expect(out.gmail).toEqual({ actions: ['gmail_search'] });
        expect(before.appTables).toEqual({ 'app-1/tbl_a': { scope: 'own', columns: ['code'] } });
    });

    it('removes the tables of that app that are no longer picked, and keeps other apps', () => {
        const before = { appTables: { 'app-1/tbl_a': { scope: 'all', columns: '*' }, 'app-2/tbl_c': { scope: 'all', columns: '*' } } };
        expect(setAppTableGrants(before, 'app-1', []).appTables).toEqual({ 'app-2/tbl_c': { scope: 'all', columns: '*' } });
        expect(setAppTableGrants({ appTables: { 'app-1/tbl_a': {} } }, 'app-1', []).appTables).toBeUndefined();
    });

    it('builds the id the server reads', () => {
        expect(appTableId('app-1', 'tbl_a')).toBe('app-1/tbl_a');
    });
});

describe('appTables is a reserved section', () => {
    it('is not an app, and an entry in it is a curated grant', () => {
        expect(isAppKey('appTables')).toBe(false);
        expect(hasCuratedGrants({ appTables: {} })).toBe(false);
        expect(hasCuratedGrants({ appTables: { 'app-1/tbl_a': { scope: 'all', columns: '*' } } })).toBe(true);
    });
});
