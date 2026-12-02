// @typecheck
/**
 * The rows a try-out did not write, held against their tables (./planTableCells.mts): a column the table needs and the
 * row leaves empty fails the try-out, as it would fail the run.
 *
 * Run: cd server && node --test core/cowork/plan/planTableCells.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { cellFactsOf } = require('./planTableCells.mts');
const { verdictOf, factSentence } = require('../../../usecases/coworkPlanTryOut.mts');
const { fakeLookups, planOf, literal } = require('./plan.testkit');

const lookups = fakeLookups();
const OWNER = { userId: 'u1', organizationId: 'o1' };
const column = (/** @type {string} */ name, /** @type {object} */ over = {}) => ({ ['key']: name.toLowerCase().replace(' ', '_'), name, type: 'text', required: true, ...over });
const TABLE = { name: 'Orders', fields: [column('Row no', { type: 'number' }), column('Title'), column('Status', { default: 'new' }), column('Total', { type: 'computed' }), column('Note', { required: false })] };
const tableOf = async () => TABLE;

const addRow = (/** @type {object} */ values, /** @type {object} */ over = {}) => planOf([
    { id: 'draft', type: 'ai_step', label: 'Write it' },
    { id: 'made', type: 'integration_action', label: 'Make an order', tool: 'outlook_compose', inputs: {} },
    { id: 'add', type: 'datatable', label: 'Save the order', op: 'add_row', datatableId: 't1', values, ...over },
]);
const steps = (/** @type {any} */ output) => new Map(Object.entries({
    draft: { stepId: 'draft', stepType: 'ai_step', status: 'success', input: null, output: { text: 'x' }, usable: true },
    made: { stepId: 'made', stepType: 'integration_action', status: 'success', input: null, output: { _dryRunSynthesised: true }, usable: true },
    add: { stepId: 'add', stepType: 'datatable', status: 'success', input: null, output: { _dryRunSynthesised: true, ...output }, usable: true },
}));
const facts = (/** @type {any} */ def, /** @type {any} */ output) => cellFactsOf(def, steps(output), OWNER, lookups, tableOf);

test('a column the table needs that the step does not fill in, by the names a person gave them', async () => {
    const def = addRow({ title: literal('A') });
    const found = await facts(def, { row: { title: 'A' } });
    assert.deepStrictEqual(found, [{ kind: 'cells_missing', stepId: 'add', step: 'Save the order', table: 'Orders', fields: ['Row no'] }]);
    assert.strictEqual(factSentence(found[0]), '\'Save the order\' does not fill in \'Row no\', which the table \'Orders\' needs.');
    const verdict = verdictOf(def, steps({ row: { title: 'A' } }), 'success', lookups, found);
    assert.deepStrictEqual([verdict.passed, verdict.problems], [false, ['\'Save the order\' does not fill in \'Row no\', which the table \'Orders\' needs.']]);
});

test('one that came out empty in the test, also for one item of a list', async () => {
    const def = addRow({ title: { kind: 'ref', path: 'steps.draft.output.title' }, row_no: literal(1) });
    assert.deepStrictEqual((await facts(def, { row: { title: null, row_no: 1 } })).map((f) => /** @type {any} */ (f).fields), [['Title']]);
    const many = { results: [{ row: { title: 'A', row_no: 1 } }, { row: { row_no: 2 } }] };
    assert.deepStrictEqual((await facts(def, many)).map((f) => /** @type {any} */ (f).fields), [['Title']]);
});

test('a filled row, a default, a computed column, and a value from a step the test held back say nothing', async () => {
    assert.deepStrictEqual(await facts(addRow({ title: literal('A'), row_no: literal(1) }), { row: { title: 'A', row_no: 1 } }), []);
    const fromHeld = addRow({ title: { kind: 'ref', path: 'steps.made.output.id' }, row_no: literal(1) });
    assert.deepStrictEqual(await facts(fromHeld, { row: { title: null, row_no: 1 } }), [], 'what it made up predicts nothing');
});

test('only steps that add a row, and a table that can be read', async () => {
    assert.deepStrictEqual(await facts(addRow({ title: literal('A') }, { op: 'update_rows' }), { updated: 0 }), []);
    const def = addRow({ title: literal('A') });
    assert.deepStrictEqual(await cellFactsOf(def, steps({ row: {} }), OWNER, lookups, async () => null), []);
    assert.deepStrictEqual(await cellFactsOf(def, steps({ row: {} }), OWNER, lookups, async () => { throw new Error('store down'); }), []);
});
