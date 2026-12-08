/**
 * Studio Home "Needs attention": an app of yours whose data could not be moved to the new
 * database is a row, with the fields to change, and "Show me" opens the app's data model.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studio/attentionChecks.engineMove.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SOURCES, evaluateAppValidation } = require('./attentionChecks');

const PROBLEMS = [
    { table: 'bikes', tableId: 'tbl_bikes01', field: 'size_code', fieldId: 'fld_odd001', reasonId: 'unknown_function', reason: 'The expression calls a function this database does not have.' },
    { table: 'bikes', tableId: 'tbl_bikes01', field: 'label', fieldId: 'fld_label1', reasonId: 'not_deterministic', reason: 'A stored computed field may only use functions that always give the same answer for the same row.' },
];

test('an app whose data was not moved is an error row that names the app and the fields', () => {
    const { findings, gaps } = evaluateAppValidation({ apps: [], notMoved: [{ id: 'app-1', name: 'Bike shop', problems: PROBLEMS }], gaps: [] });
    assert.deepEqual(gaps, []);
    const row = findings.find((f) => f.code === 'app.data_not_moved');
    assert.ok(row, JSON.stringify(findings));
    assert.equal(row.severity, 'error');
    assert.equal(row.kind, 'app');
    assert.equal(row.targetRef.id, 'app-1');
    assert.equal(row.message, 'The data of "Bike shop" could not be moved to the new database');
    assert.match(row.remediation, /Open its data model and change 2 fields: bikes\.size_code, bikes\.label/);
});

test('a failure without fields still asks to open the data model', () => {
    const { findings } = evaluateAppValidation({ apps: [], notMoved: [{ id: 'app-2', name: '', problems: [] }] });
    const row = findings.find((f) => f.code === 'app.data_not_moved');
    assert.ok(row);
    assert.equal(row.message, 'The data of this app could not be moved to the new database');
    assert.match(row.remediation, /Open its data model to see why/);
});

test('"Show me" of that row opens the app\'s data model; other app rows keep their link', () => {
    const source = SOURCES.find((s) => s.key === 'appValidation');
    assert.ok(source && typeof source.linkFor === 'function');
    assert.equal(source.linkFor({ code: 'app.data_not_moved', kind: 'app', targetRef: { kind: 'app', id: 'app 1' } }), '/app/studio/apps/app%201/data');
    assert.equal(source.linkFor({ code: 'component.control_inert', kind: 'app', targetRef: { kind: 'app', id: 'app-1' } }), '/app/studio/apps/app-1');
});

test('the loader asks which of your apps were not moved; a failed look is a gap, not silence', async () => {
    const source = SOURCES.find((s) => s.key === 'appValidation');
    assert.ok(source);
    const apps = [{ id: 'app-1', name: 'Bike shop', userId: 'u1' }];
    const d = {
        audience: { resolveAudienceContext: async () => ({ userId: 'u1', orgIds: new Set(), memberOrgIds: null, userGroups: [] }) },
        studioAppStore: {
            getAccessibleStudioApps: async () => apps,
            canWriteStudioApp: () => true,
            getStudioApp: async (/** @type {string} */ id) => ({ ...apps[0], id, definition: {} }),
        },
        mapLimited: async (/** @type {any[]} */ list, /** @type {number} */ _n, /** @type {Function} */ fn) => Promise.all(list.map((x) => fn(x))),
        appEngine: { failedMoves: async (/** @type {string[]} */ ids) => (ids.includes('app-1') ? [{ id: 'app-1', problems: PROBLEMS }, { id: 'not-yours', problems: [] }] : []) },
    };
    const data = await source.load(/** @type {any} */ ({}), /** @type {any} */ (d));
    assert.deepEqual(data.notMoved, [{ id: 'app-1', name: 'Bike shop', problems: PROBLEMS }], 'only apps of yours');

    const broken = { ...d, appEngine: { failedMoves: async () => { throw new Error('connection lost'); } } };
    const partial = await source.load(/** @type {any} */ ({}), /** @type {any} */ (broken));
    assert.deepEqual(partial.notMoved, []);
    assert.ok(partial.gaps.includes('apps:engine'));
});
