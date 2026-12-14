'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { playComponentJourney } = require('./appStudioRenderJourney.mts');

function browser({ ready = true, missing } = {}) {
    const calls = [];
    function control(name) {
        const run = (kind, value) => {
            if (name === missing) throw new Error('contents of the browser');
            calls.push([kind, name, value]);
        };
        return {
            or() { return this; },
            filter(options) { assert.deepEqual(options, { visible: true }); return this; },
            first() { return this; },
            click: () => run('click'),
            fill: (value) => run('fill', value),
            evaluate: () => name === 'Country',
            selectOption: ({ label }) => run('select', label),
            waitFor: () => run('visible'),
        };
    }
    const inner = {
        getByRole: (_, { name, exact }) => { assert.equal(exact, true); return control(name); },
        getByLabel: control, getByPlaceholder: control, getByText: control,
    };
    return {
        calls,
        page: {
            evaluate: async () => ready,
            frameLocator(selector) {
                assert.equal(selector, '[data-app-code-component="drawn"] iframe');
                return { frameLocator: (child) => { assert.equal(child, 'iframe'); return inner; } };
            },
        },
    };
}

test('plays each instruction in the inner component and treats the label as literal text', async () => {
    const { page, calls } = browser();
    const journey = [{ fill: 'Find [item]', value: 'A' }, { fill: 'Country', value: 'Belgium' }, { click: 'Review A' }, { waitFor: { text: 'Ready' } }];
    assert.equal(await playComponentJourney(page, journey), null);
    assert.deepEqual(calls, [
        ['fill', 'Find [item]', 'A'], ['select', 'Country', 'Belgium'], ['click', 'Review A', undefined], ['visible', 'Ready', undefined],
    ]);
});

test('a missing or ambiguous control stops the journey without reporting page content or trying a later step', async () => {
    const { page, calls } = browser({ missing: 'Unavailable' });
    const result = await playComponentJourney(page, [{ click: 'First' }, { click: 'Unavailable' }, { click: 'Never' }]);
    assert.deepEqual(result, { index: 1, target: 'Unavailable' });
    assert.equal(calls.length, 1);
});

test('an ordinary screenshot never runs the component journey', async () => {
    assert.equal(await playComponentJourney({}, []), null);
    const { page, calls } = browser({ ready: false });
    assert.deepEqual(await playComponentJourney(page, [{ click: 'First' }]), { index: 0, target: 'First' });
    assert.equal(calls.length, 0);
});
