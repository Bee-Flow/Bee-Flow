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
