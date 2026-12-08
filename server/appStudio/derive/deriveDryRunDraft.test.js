/**
 * The dry run of rules the split wizard has not saved yet (deriveTry.mts dryRunRules), on both
 * engines: the rules may fill fields that are not columns yet (draft fields), the stored rows are
 * read by their stored columns only, and the answer counts the rows the rules would fill. Rules a
 * save would refuse are a 422; nothing is written.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveDryRunDraft.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootLinkedEngines, useEngineAsAppStore } = require('../../testUtils/linkedEngines.testkit');
const { validateDataModel } = require('../dataModel');
const { writeRecordBatch } = require('../actionExecutor/records');
const { dryRunRules } = require('./deriveTry.mts');

const app = { id: 'app-ddr', userId: 'owner-1', organizationId: 'org-1' };
const PARTS = {
    id: 'tbl_ddr00001', key: 'parts', name: 'Parts',
    fields: [
        { id: 'fld_ddrdesc1', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_ddrbrnd1', key: 'brand', name: 'Brand', type: 'text' },
    ],
};
const MODEL = { modelVersion: 1, tables: [PARTS] };
const ctx = { app, model: MODEL, table: PARTS };
const OWNER = { viewer: { id: app.userId, role: 'owner' }, multiRow: true, derive: false };
const SPEEDS = { id: 'dr_ddrspd01', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] };
const BRAND = { id: 'dr_ddrbrd01', kind: 'keywords', from: 'description', target: 'maker', cases: [{ value: 'TORVEL', patterns: ['TORVEL'] }, { value: 'VANTRO', patterns: ['VANTRO'] }] };
const DRAFT = [{ key: 'speeds', type: 'number', name: 'Speeds' }, { key: 'maker', type: 'text', name: 'Maker' }];

const closers = [];
let engines;
test.after(async () => { for (const end of closers.reverse()) await end(); });

test('(setup) the model on both engines', async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    engines = await bootLinkedEngines(MODEL, closers);
});

const ROWS = [
    { description: 'TORVEL RD5 11SPD', brand: 'x' },
    { description: 'VANTRO CITY 8SPD', brand: 'x' },
    { description: 'MERLOK BELL', brand: 'x' },
    { description: 'TORVEL BELL', brand: 'x' },
];

async function onBoth(fn) {
    for (const engine of Object.values(engines)) {
        await engine.run('DELETE FROM "parts"', []);
        const restore = useEngineAsAppStore(engine);
        try {
            await writeRecordBatch(app, MODEL, PARTS, ROWS, OWNER);
            await fn(engine);
        } finally { restore(); }
    }
}

test('rules that fill draft fields count the rows they would fill, and write nothing', async () => {
    await onBoth(async (engine) => {
        const dry = await dryRunRules(ctx, { rules: [SPEEDS, BRAND], fields: DRAFT, sample: 2 });
        assert.deepEqual([dry.dryRun, dry.rows, dry.total, dry.wouldChange, dry.errors], [true, 4, 4, 3, 0], engine.dialect);
        assert.equal(dry.sample.length, 2);
        assert.deepEqual(Object.keys(dry.sample[0].after), ['speeds', 'maker']);
        const one = await dryRunRules(ctx, { rules: [SPEEDS], fields: DRAFT });
        assert.equal(one.wouldChange, 2, `${engine.dialect}: two rows hold a number of speeds`);
        const cols = (await engine.all('SELECT * FROM "parts" LIMIT 1', [])).map((r) => Object.keys(r))[0];
        assert.ok(!cols.includes('speeds'), 'no column was made');
    });
});

test('rules a save would refuse are a 422 that names the field, before anything is read', async () => {
    await assert.rejects(dryRunRules(ctx, { rules: [SPEEDS] }), (e) => e.status === 422 && e.code === 'invalid_rules' && /speeds/.test(e.message));
    await assert.rejects(dryRunRules(ctx, { rules: [] }), (e) => e.code === 'no_derive_rules');
});
