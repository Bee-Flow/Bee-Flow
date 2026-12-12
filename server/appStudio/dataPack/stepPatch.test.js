'use strict';
/**
 * A change to a model table's steps as a patch (stepPatch.mts): one step sent, the whole list built
 * from the saved steps, so the confirmation card and the save see a plain list; a patch that does
 * not fit is refused with a sentence and nothing else runs.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataPack/stepPatch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { applyStepPatch, expandRecipePatch } = require('./stepPatch.mts');
const { warehouseConfirmPrompt } = require('../warehouse/heldSources.mts');
const { clientDesk } = require('./dataPack.testkit');

const saved = () => clientDesk().tables[0].recipe.steps;
const tidy = { derive: { customer_key: "lpad(trim(customer_no), 5, '0')" } };

test('add, change, remove and move, in order, steps counted from 1', () => {
    const s = saved();
    assert.deepEqual(applyStepPatch(s, [{ op: 'add', after: 1, step: tidy }]).steps, [s[0], tidy, s[1], s[2], s[3]]);
    assert.deepEqual(applyStepPatch(s, [{ op: 'change', at: 3, step: tidy }]).steps, [s[0], s[1], tidy, s[3]]);
    assert.deepEqual(applyStepPatch(s, [{ op: 'remove', at: 2 }]).steps, [s[0], s[2], s[3]]);
    assert.deepEqual(applyStepPatch(s, [{ op: 'move', at: 4, to: 2 }]).steps, [s[0], s[3], s[1], s[2]]);
    assert.deepEqual(applyStepPatch(s, [{ op: 'add', after: 4, step: tidy }, { op: 'remove', at: 2 }]).steps, [s[0], s[2], s[3], tidy]);
    assert.deepEqual(s, saved(), 'the saved steps are not touched');
});

test('a patch that does not fit is refused with what fits', () => {
    for (const patch of [[], 'x', [{ op: 'add', after: 9, step: tidy }], [{ op: 'remove', at: 1 }], [{ op: 'change', at: 2, step: { a: 1, b: 2 } }], [{ op: 'swap', at: 2 }], [{ op: 'move', at: 2, to: 1 }]]) {
        const r = applyStepPatch(saved(), patch);
        assert.ok(r.error && r._fixHint, JSON.stringify(patch));
    }
    assert.match(applyStepPatch(saved(), [{ op: 'remove', at: 1 }]).error, /step 1 is where the rows come from/);
});

test('app_set_recipe with a patch becomes the whole list before the confirmation card reads it', () => {
    const draft = { dataModel: clientDesk() };
    const e = expandRecipePatch('app_set_recipe', { tableId: 'tbl_inv', patch: [{ op: 'add', after: 1, step: tidy }] }, draft);
    assert.deepEqual(e.args, { tableId: 'tbl_inv', steps: [...saved().slice(0, 1), tidy, ...saved().slice(1)] });
    assert.match(warehouseConfirmPrompt('app_set_recipe', e.args, draft), /Save the new steps with 5 steps of table "Invoices"\?/);
    // Untouched: another tool, a call with steps, a call without a patch.
    const other = { tableId: 'tbl_inv', patch: [] };
    assert.equal(expandRecipePatch('app_preview_recipe', other, draft).args, other);
    const withSteps = { tableId: 'tbl_inv', steps: [{ from: 'tbl_raw' }], patch: [{ op: 'remove', at: 2 }] };
    assert.equal(expandRecipePatch('app_set_recipe', withSteps, draft).args, withSteps);
    // Refused: a table without steps, a patch that does not fit.
    assert.match(expandRecipePatch('app_set_recipe', { tableId: 'tbl_cus', patch: [{ op: 'remove', at: 2 }] }, draft).refusal.error, /give tableId of one/);
    assert.match(expandRecipePatch('app_set_recipe', { tableId: 'tbl_inv', patch: [{ op: 'remove', at: 9 }] }, draft).refusal.error, /does not fit the 4 saved steps/);
});

test('the recipe tool expands a patch itself too (a call that did not pass the chat loop)', async () => {
    const { setRecipeTool } = require('../warehouse/recipeTools.mts');
    let persisted = null;
    const deps = {
        availability: async () => ({ ok: true }),
        persist: async (_d, next) => { persisted = next; return { error: 'stop here' }; },
        payload: {}, audit: async () => {},
    };
    const rd = { queryAi: async () => ({ ok: true }), modelDeps: () => ({}) };
    const draft = { appId: 'app_1', userId: 'u1', dataModel: clientDesk() };
    const r = await setRecipeTool(draft, { tableId: 'tbl_inv', patch: [{ op: 'remove', at: 9 }] }, deps, rd);
    assert.match(r.error, /does not fit/);
    assert.equal(persisted, null, 'nothing saved');
});
