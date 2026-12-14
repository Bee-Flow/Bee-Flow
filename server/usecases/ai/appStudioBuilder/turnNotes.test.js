'use strict';

/**
 * The machine notes of a builder turn (./turnNotes.js): what the editor may tell the model about
 * where the person is. Pure, so tested here rather than through the route harness of
 * ../appStudioBuilder.test.js.
 *
 * Run: cd server && node --test usecases/ai/appStudioBuilder/turnNotes.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { sanitizeEditorContext, renderEditorContextNote } = require('./turnNotes');

test('sanitizeEditorContext whitelists, bounds and rejects junk', () => {
    assert.strictEqual(sanitizeEditorContext(undefined), null);
    assert.strictEqual(sanitizeEditorContext('nope'), null);
    assert.strictEqual(sanitizeEditorContext({}), null);
    assert.strictEqual(sanitizeEditorContext({ evil: 'x' }), null);

    const full = sanitizeEditorContext({
        screenId: 'scr_abc123',
        nodeId: 'cmp_x1',
        boundTableId: 'tbl_t1',
        templateId: 'crm-pipeline',
        selectedNodeIds: ['cmp_a', 'cmp_b', 42, 'x'.repeat(65), ...Array.from({ length: 30 }, (_, i) => `cmp_extra${i}`)],
        injected: 'dropped',
    });
    assert.strictEqual(full.screenId, 'scr_abc123');
    assert.strictEqual(full.templateId, 'crm-pipeline');
    assert.strictEqual(full.injected, undefined, 'unknown keys dropped');
    assert.strictEqual(full.selectedNodeIds.length, 20, 'selection capped at 20');
    assert.ok(!full.selectedNodeIds.includes(42) && !full.selectedNodeIds.some((s) => s.length > 64), 'non-strings/oversized dropped');

    // oversized scalar ids dropped
    assert.strictEqual(sanitizeEditorContext({ screenId: 'x'.repeat(65) }), null);
});

test('the approved-plan note names the moves and the image notes only for a plan that carries them', () => {
    const { renderApprovedPlanNote } = require('./turnNotes');
    const plain = renderApprovedPlanNote({ title: 'T', screens: [{ name: 'Home' }] });
    assert.doesNotMatch(plain, /moves|imageNotes/);
    const redesign = renderApprovedPlanNote({
        title: 'T', imageNotes: 'A cluttered home screen with loose filters.',
        screens: [{ name: 'Home', moves: [{ from: 'Loose filters at the top', to: 'One Filters card' }] }],
    });
    assert.match(redesign, /`moves` are the regrouping the user approved: shoot each screen first \(app_screenshot\)/);
    assert.match(redesign, /`imageNotes` say what the picture the user attached showed/);
});

test('the context of "Change with AI" names the action and the event slot', () => {
    const context = sanitizeEditorContext({ nodeId: 'cmp_b', actionId: 'act_submit', event: 'onClick', actionOther: 'dropped' });
    assert.deepStrictEqual(context, { nodeId: 'cmp_b', actionId: 'act_submit', event: 'onClick' });
    const note = renderEditorContextNote(context);
    assert.match(note, /focused component: cmp_b/);
    assert.match(note, /action to change: act_submit/);
    assert.match(note, /event slot to change: onClick/);
    assert.strictEqual(sanitizeEditorContext({ actionId: 'x'.repeat(65) }), null);
});

test('the context of "Bewerken" on a test names the test and how it is changed', () => {
    const context = sanitizeEditorContext({ kind: 'test', testId: 'sat_1', actionId: 'act_submit' });
    assert.deepStrictEqual(context, { kind: 'test', testId: 'sat_1', actionId: 'act_submit' });
    const note = renderEditorContextNote(context);
    assert.match(note, /test to change: sat_1/);
    assert.match(note, /app_propose_expectation/);
});

test('the context of "Bewerken" on a measure names the measure and the tools that change and check it', () => {
    const context = sanitizeEditorContext({ kind: 'measure', measureId: 'msr_a1b2c3' });
    assert.deepStrictEqual(context, { kind: 'measure', measureId: 'msr_a1b2c3' });
    const note = renderEditorContextNote(context);
    assert.match(note, /measure to change: msr_a1b2c3/);
    assert.match(note, /app_upsert_measure/);
});

test('the context of "Bewerken" on a visual of a report names the visual and the props that change how it behaves', () => {
    const context = sanitizeEditorContext({ kind: 'visual', nodeId: 'cmp_chart001', screenId: 'scr_sales001' });
    assert.deepStrictEqual(context, { kind: 'visual', nodeId: 'cmp_chart001', screenId: 'scr_sales001' });
    const note = renderEditorContextNote(context);
    assert.match(note, /visual to change: cmp_chart001/);
    assert.match(note, /app_update_component/);
    assert.match(note, /interactions, drill and drillTarget/);
});

test('the context of "Bewerken" on a step of a model table names the table, the step and its kind', () => {
    const context = sanitizeEditorContext({ kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: 2, stepKind: 'filter', ignored: 'x' });
    assert.deepStrictEqual(context, { kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: 2, stepKind: 'filter' });
    const note = renderEditorContextNote(context);
    assert.match(note, /recipe step to change: step 3 \(filter\) of the model table tbl_mod001/);
    assert.match(note, /app_get_data_model/);
    // A column for this step goes to the card in the query editor of this table, so the call names the table and the step.
    assert.match(note, /app_propose_column \{ tableId: "tbl_mod001", upTo: 2, name, expr \}/);
    assert.match(note, /card in the query editor/);
    assert.equal(sanitizeEditorContext({ kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: -1 })?.stepIndex, undefined);
    assert.equal(sanitizeEditorContext({ kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: 1.5 })?.stepIndex, undefined);
});

test('the context of "Bewerken" on a code file names the file and the tools that change and build it', () => {
    const context = sanitizeEditorContext({ kind: 'codeFile', filePath: 'components/OrderTable/index.tsx' });
    assert.deepStrictEqual(context, { kind: 'codeFile', filePath: 'components/OrderTable/index.tsx' });
    const note = renderEditorContextNote(context);
    assert.match(note, /code file to change: components\/OrderTable\/index\.tsx/);
    assert.match(note, /app_code_write/);
    assert.equal(sanitizeEditorContext({ filePath: 'x'.repeat(201) }), null);
});

test('the context of "Bewerken" in the source panel names the source and the tools that look at, change and try it', () => {
    const context = sanitizeEditorContext({ kind: 'source', sourceId: 'conn_src001' });
    assert.deepStrictEqual(context, { kind: 'source', sourceId: 'conn_src001' });
    const note = renderEditorContextNote(context);
    assert.match(note, /source to change: conn_src001/);
    assert.match(note, /app_upsert_source/);
});
