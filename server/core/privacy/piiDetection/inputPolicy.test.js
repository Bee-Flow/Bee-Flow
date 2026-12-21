const test = require('node:test');
const assert = require('node:assert/strict');
const { degradedOutsideScope, inputFailureMode } = require('./inputPolicy.mts');

test('only a known, disjoint degradation permits treating the scan as complete', () => {
    for (const affected of [undefined, null, [], ['Email'], ['Person', 'Email']]) {
        assert.equal(degradedOutsideScope(affected, ['Email']), false);
    }
    assert.equal(degradedOutsideScope(['Person'], ['Email']), true);
    assert.equal(degradedOutsideScope(['Person'], null), false);
});

test('only explicit fail_open allows an incomplete scan', () => {
    assert.equal(inputFailureMode({ piiFailureMode: 'broken' }), 'fail_closed');
    assert.equal(inputFailureMode({ piiFailureMode: 'fail_closed', dlpFailureMode: 'fail_open' }), 'fail_closed');
    assert.equal(inputFailureMode({ dlpFailureMode: 'fail_open' }), 'fail_open');
    assert.equal(inputFailureMode(null, { piiFailureMode: 'fail_open' }), 'fail_open');
    assert.equal(inputFailureMode(null), 'fail_closed');
});
