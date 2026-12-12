'use strict';

/**
 * The spec of a screen test (appTests/kinds/screen.mts): what is accepted and what is refused by name.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appTests/kinds/screen.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { screenTestKind, screensForForm } = require('./screen.mts');
const { checkScreenSpec } = require('./screenSpec.mts');
const { publicTestKind } = require('./public.mts');
const { TEST_KIND_NAMES } = require('../kinds.mts');

const DEF = {
    screens: [{ id: 's1', name: 'Home', sections: [{ id: 'sec', children: [{ id: 'btn_a', type: 'button', props: { label: 'Go' }, onClick: 'act_a' }, { id: 'in_a', type: 'input_text', props: { label: 'Name' } }] }] }],
    actions: { act_a: { kind: 'sequence', steps: [] } },
};
const check = (args, kind = screenTestKind) => kind.check(DEF, { screenId: 's1' }, { name: 'a test', ...args });
const SHOWS = [{ path: 'dom.text', op: 'contains', value: 'x' }];

test('the register knows the kind, and a public test can name a page', () => {
    assert.ok(TEST_KIND_NAMES.includes('screen'));
    assert.deepEqual(screenTestKind.readTarget({ target: { screenId: 's1' } }), { target: { screenId: 's1' }, targetKey: 's1' });
    assert.deepEqual(publicTestKind.readTarget({ target: { screenId: 's1' } }), { target: { screenId: 's1' }, targetKey: 'screen:s1' });
    assert.match(screenTestKind.readTarget({ target: {} }).error, /needs the id of a screen/);
});

test('a spec with a journey, expectations on the page and a baseline is accepted and kept as it is', () => {
    const out = check({ as: 'persona:rep', viewport: 'mobile', reach: true, baseline: true, journey: [{ click: 'btn_a' }, { fill: 'in_a', value: 'Ann' }, { waitFor: { text: 'Saved' } }], expect: [{ path: 'dom.node.btn_a.exists', op: 'is', value: true }, { path: 'rows.orders.count', op: 'eq', value: 2 }] });
    assert.equal(out.error, undefined, JSON.stringify(out));
    assert.equal(out.spec.viewport, 'mobile');
    assert.equal(out.spec.journey.length, 3);
});

test('a screen test needs a check, or a baseline to compare with', () => {
    assert.equal(check({ expect: [] }).key, 'studio_tests.err_screen_expect');
    assert.equal(check({ baseline: true, expect: [] }).error, undefined);
});

test('what does not fit is refused with a sentence: another word, a node that is not on the screen, a path nothing reads', () => {
    assert.match(check({ expect: SHOWS, colour: 'red' }).error, /spec\.colour is not part of a test/);
    assert.equal(check({ journey: [{ click: 'btn_gone' }], expect: SHOWS }).key, 'studio_tests.err_screen_node');
    assert.equal(check({ journey: [{ press: 'btn_a' }], expect: SHOWS }).key, 'studio_tests.err_journey_step');
    assert.match(check({ expect: [{ path: 'dom.nope', op: 'is', value: 1 }] }).error, /not|starts with/);
    assert.equal(check({ viewport: 'watch', expect: SHOWS }).key, 'studio_tests.err_viewport');
    assert.equal(check({ as: 'rep', expect: SHOWS }).key, 'studio_tests.err_as');
    assert.equal(screenTestKind.check(DEF, { screenId: 'gone' }, { name: 'x', expect: SHOWS }).key, 'studio_tests.err_screen_gone');
});

test('a page of the public surface is looked at as a visitor: no persona to name', () => {
    assert.match(check({ as: 'persona:rep', expect: SHOWS }, publicTestKind).error, /spec\.as is not part of a test/);
    assert.equal(check({ expect: SHOWS }, publicTestKind).error, undefined);
});

test('the form of the Tests view lists the screens with the parts a journey can name', () => {
    assert.deepEqual(screensForForm(DEF), [{ id: 's1', name: 'Home', nodes: [{ id: 'btn_a', type: 'button', label: 'Go' }, { id: 'in_a', type: 'input_text', label: 'Name' }] }]);
});

test('turning a baseline off is a change the assistant may not make on a saved test', () => {
    assert.deepEqual(screenTestKind.changedParts(DEF, { screenId: 's1' }, { baseline: true, journey: [] }, { journey: [] }), ['baseline']);
    assert.deepEqual(screenTestKind.changedParts(DEF, { screenId: 's1' }, { journey: [] }, { journey: [], expect: [] }), []);
});

test('a baseline test is not a smoke test; a test that only checks the run is', () => {
    assert.equal(screenTestKind.isSmoke({ baseline: true, expect: [] }), false);
    assert.equal(screenTestKind.isSmoke({ expect: [{ path: 'ok', op: 'is', value: true }] }), true);
    assert.equal(checkScreenSpec(DEF, { screenId: 's1' }, { name: 'x', expect: [{ path: 'ok', op: 'is', value: true }] }, 'persona').error, undefined);
});
