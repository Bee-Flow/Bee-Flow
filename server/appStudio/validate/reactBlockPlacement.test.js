'use strict';

/**
 * react_block placement (customBlockChecks.mts checkReactBlockPlacement): a block in the
 * per-row template of a repeater, list or kanban warns react_block.in_repeat (one frame per
 * row), and a screen with more than MAX_REACT_BLOCKS_PER_SCREEN blocks warns
 * react_block.crowded. Both are warnings: the app still saves.
 *
 * Run: cd server && node --test appStudio/validate/reactBlockPlacement.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { checkReactBlockPlacement, MAX_REACT_BLOCKS_PER_SCREEN } = require('./customBlockChecks.mts');
const { validateAppDefinition } = require('../validate');
const { emptyDefinition } = require('../componentSpecs');

let seq = 0;
const block = () => ({ id: `cmp_rb${++seq}`, type: 'react_block', props: {} });
const screenOf = (...children) => ({ id: 'scr_one', sections: [{ id: 'sec_one', children }] });

function run(screen) {
    const warnings = [];
    checkReactBlockPlacement(screen, 'screens[0]', { pushW: (w) => warnings.push(w) });
    return warnings;
}

test('a block on the screen or in a plain container does not warn', () => {
    assert.deepEqual(run(screenOf(block(), { id: 'cmp_box', type: 'container', children: [block()] })), []);
});

test('a block inside a repeating template warns in_repeat at its own path, at any depth', () => {
    for (const host of ['repeater', 'list', 'kanban']) {
        const tree = screenOf({ id: 'cmp_host', type: host, props: {}, children: [{ id: 'cmp_row', type: 'container', children: [block()] }] });
        const warnings = run(tree);
        assert.deepEqual(warnings.map((w) => [w.code, w.path]), [['react_block.in_repeat', 'screens[0].sections[0].children[0].children[0].children[0]']], host);
        assert.match(warnings[0].hint, /ONE react_block/);
    }
});

test('more than the per-screen maximum warns crowded once, at the screen', () => {
    const at = Array.from({ length: MAX_REACT_BLOCKS_PER_SCREEN }, block);
    assert.deepEqual(run(screenOf(...at)), []);
    const warnings = run(screenOf(...at, { id: 'cmp_box2', type: 'container', children: [block()] }));
    assert.deepEqual(warnings.map((w) => [w.code, w.path]), [['react_block.crowded', 'screens[0]']]);
});

test('validateAppDefinition reports both as warnings, not errors', () => {
    const def = emptyDefinition('Placement');
    def.screens[0].sections[0].children = [
        ...Array.from({ length: MAX_REACT_BLOCKS_PER_SCREEN }, block),
        { id: 'cmp_rep', type: 'repeater', props: {}, children: [block()] },
    ];
    const { errors, warnings } = validateAppDefinition(def, { dataModel: { tables: [] }, datasets: [] });
    const codes = warnings.map((w) => w.code);
    assert.ok(codes.includes('react_block.in_repeat') && codes.includes('react_block.crowded'), codes.join(', '));
    assert.ok(!errors.some((e) => String(e.code).startsWith('react_block.')));
});

test('a malformed screen is ignored', () => {
    assert.deepEqual(run(null), []);
    assert.deepEqual(run({ sections: 'x' }), []);
    assert.deepEqual(run({ sections: [null, { children: [null, 'x'] }] }), []);
});
