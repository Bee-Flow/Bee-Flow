'use strict';

/**
 * The feature switch module (./featureSwitch.mts) and its one test form
 * (./featureSwitch.testkit.mts), run here on a switch of its own and, below, on a switch that
 * requires another.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { defineSwitch, envSwitchOn, _setOrgStore } = require('./featureSwitch.mts');
const { switchMatrix, withSwitchCase, SWITCH_CASES } = require('./featureSwitch.testkit.mts');

const base = defineSwitch({ name: 'test_base', env: 'BF_TEST_SWITCH_BASE', defaultOn: true, label: 'The base' });
const child = defineSwitch({ name: 'test_child', env: 'BF_TEST_SWITCH_CHILD', defaultOn: false, label: 'The child', requires: base });

switchMatrix(test, base, async ({ on, orgId }) => {
    assert.equal(await base.isOn(orgId), on);
    const state = await base.state(orgId);
    if (!on) assert.match(base.offSentence(state), state.off === 'installation' ? /BF_TEST_SWITCH_BASE=0/ : /this organisation/);
});

test('the form is three cases: installation off, organisation off, both on', () => {
    assert.deepEqual(SWITCH_CASES.map((c) => [c.name, c.on]), [['installation off', false], ['organisation off', false], ['both on', true]]);
});

test('a switch that requires another is off while that one is off, whatever its own level says', async () => {
    process.env.BF_TEST_SWITCH_CHILD = '1';
    try {
        await withSwitchCase(base, SWITCH_CASES[0], async () => {
            const state = await child.state('org_x');
            assert.deepEqual(state, { on: false, off: 'requires' });
            assert.match(child.offSentence(state), /needs The base/);
        });
        await withSwitchCase(base, SWITCH_CASES[2], async () => assert.equal(await child.isOn('org_x'), true));
    } finally {
        delete process.env.BF_TEST_SWITCH_CHILD;
    }
    assert.equal(child.installationOn(), false, 'defaultOn false: off until the env value turns it on');
});

test('env words: 0/false/off/no turn off, 1/true/on/yes turn on, anything else is the default', () => {
    for (const [raw, expected] of [['0', false], ['FALSE', false], [' off ', false], ['no', false], ['1', true], ['yes', true], ['maybe', true], ['', true]]) {
        process.env.BF_TEST_SWITCH_WORDS = raw;
        assert.equal(envSwitchOn('BF_TEST_SWITCH_WORDS', true), expected, raw);
    }
    delete process.env.BF_TEST_SWITCH_WORDS;
});

test('an organisation setting that cannot be read follows the installation, and a cleared setting is removed', async () => {
    _setOrgStore({ read: async () => { throw new Error('store down'); }, write: async () => {} });
    try {
        assert.equal(await base.isOn('org_x'), true);
    } finally {
        _setOrgStore();
    }
    const stored = new Map([['org_y', { test_base: false, other: true }]]);
    _setOrgStore({ read: async (id) => stored.get(id) || null, write: async (id, v) => { stored.set(id, v); } });
    try {
        assert.equal(await base.isOn('org_y'), false);
        await base.setForOrganization('org_y', null);
        assert.deepEqual(stored.get('org_y'), { other: true });
        assert.equal(await base.isOn('org_y'), true);
    } finally {
        _setOrgStore();
    }
});

test('a name is defined once', () => {
    assert.throws(() => defineSwitch({ name: 'test_base', env: 'X', defaultOn: true, label: 'x' }), /defined twice/);
});
