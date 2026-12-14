'use strict';

/**
 * The reach smoke (./reachSmoke.mts) fails when a role reads more rows than the access contract
 * says it may: the counts here come from a stand-in twin, so the comparison itself is what is
 * tested (the twin's real counts are in ./twin.pg.test.js).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/reachSmoke.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { reachSmoke } = require('./reachSmoke.mts');

const TABLE = {
    id: 'tbl_deals', key: 'deals', name: 'Deals', fields: [{ id: 'fld_owner', key: 'owner_name', name: 'Owner', type: 'text' }],
    access: { default: 'none', roles: { rep: { read: 'own', create: true, update: 'own', delete: 'none' }, guest: { read: 'none', create: false, update: 'none', delete: 'none' } }, rowFilters: {} },
};
const MODEL = { modelVersion: 1, tables: [TABLE], roles: [{ key: 'rep' }, { key: 'guest' }], roleMapping: { default: null, byGroup: {} } };
const DEF = { schemaVersion: 3, actions: {}, roles: [{ id: 'rep' }, { id: 'guest' }] };

/**
 * A stand-in twin answering the smoke's counts per table in the order it asks them: `total` rows,
 * `own` of them by the viewer, `reads` as the role's filter reads, `others` another persona made
 * that the role could change.
 */
function deps(counts) {
    const order = [counts.total, counts.own, counts.reads, counts.others];
    let asked = 0;
    return {
        query: async (fn) => fn(async () => ({ rows: [{ n: order[asked++ % order.length] }], changes: 0 })),
        viewerOf: async (persona) => ({ id: `persona:${persona.key}`, role: persona.role, organizationId: null }),
    };
}

test('a role that reads only its own rows passes; one that reads more fails, naming the persona, table and counts', async () => {
    const personas = [{ key: 'ann', role: 'rep' }];
    const ok = await reachSmoke(DEF, MODEL, personas, deps({ total: 5, own: 2, reads: 2, others: 0 }));
    assert.ok(ok.length > 0 && ok.every((l) => l.pass), JSON.stringify(ok));
    const more = await reachSmoke(DEF, MODEL, personas, deps({ total: 5, own: 2, reads: 4, others: 0 }));
    const read = more.find((l) => l.check === 'read');
    assert.equal(read.pass, false);
    assert.match(read.reason, /persona "ann" reads 4 rows of "Deals"/);
});

test('a role that may change only its own rows, but could change another persona\'s, fails', async () => {
    const out = await reachSmoke(DEF, MODEL, [{ key: 'ann', role: 'rep' }], deps({ total: 5, own: 2, reads: 2, others: 1 }));
    const update = out.find((l) => l.check === 'update_other');
    assert.equal(update.pass, false);
    assert.match(update.reason, /could change 1 rows of "Deals" that another persona made/);
});

test('a role without access reads nothing, or fails', async () => {
    const none = await reachSmoke(DEF, MODEL, [{ key: 'gus', role: 'guest' }], deps({ total: 5, own: 0, reads: 1, others: 0 }));
    assert.equal(none.find((l) => l.check === 'read').pass, false);
});
