'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { emptyDefinition } = require('../componentSpecs');
const { canonicalizeAppDefinition } = require('../canonicalize');
const { validateAppDefinition } = require('../validate');

const formula = { kind: 'formula', expr: 'item.label' };

for (const type of ['react_block', 'custom_block', 'code_component']) {
    test(`${type} keeps its checked configuration and accepts dynamic visibility`, () => {
        const def = emptyDefinition();
        const computed = type === 'code_component'
            ? { component: formula, events: formula, queries: formula, values: formula, vars: formula, targets: formula, design: formula }
            : { block: formula };
        const visibleWhen = { kind: 'formula', expr: 'true' };
        def.screens[0].sections[0].children.push(
            { id: 'cmp_framed', type, props: {}, computed, visibleWhen },
            { id: 'cmp_normal', type: 'text', props: { text: 'Title' }, computed: { text: formula } },
        );
        const path = 'screens[0].sections[0].children[0].computed';
        const rejected = f => f.code === 'node.computed_frame' && f.path === path;
        assert.ok(validateAppDefinition(def).errors.some(rejected), 'reject an uncleaned definition');
        const { def: clean, repairs } = canonicalizeAppDefinition(def);
        assert.ok(repairs.some(rejected), 'explain the repair');
        const [framed, normal] = clean.screens[0].sections[0].children;
        assert.equal(framed.computed, undefined);
        assert.deepEqual(framed.visibleWhen, visibleWhen);
        assert.deepEqual(normal.computed, { text: formula });
        assert.ok(!validateAppDefinition(clean).errors.some(rejected));
    });
}
