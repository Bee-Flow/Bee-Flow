'use strict';
/**
 * The budget of one turn in the Data area: the first round always runs, then the tool calls and
 * the token ceiling stop it; 0 means no limit, and the env values are read per call.
 * Run: cd server && node --test appStudio/dataPack/dataTurnBudget.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { overDataBudget, dataTurnCeiling, dataTurnToolCalls, requestTokens } = require('./dataTurnBudget.mts');

const big = [{ role: 'user', content: 'x'.repeat(40_000) }];
const small = [{ role: 'user', content: 'hello' }];

test('the first round always runs; later rounds stop at the tool calls or at the ceiling', () => {
    const limits = { ceiling: 8_000, toolCalls: 8 };
    assert.equal(overDataBudget({ iter: 0, messages: big, tools: [], toolCalls: 99 }, limits), null);
    assert.equal(overDataBudget({ iter: 1, messages: small, tools: [], toolCalls: 8 }, limits), 'tool_calls');
    assert.equal(overDataBudget({ iter: 1, messages: big, tools: [], toolCalls: 1 }, limits), 'ceiling');
    assert.equal(overDataBudget({ iter: 1, messages: small, tools: [], toolCalls: 1 }, limits), null);
    assert.equal(overDataBudget({ iter: 3, messages: big, tools: [], toolCalls: 50 }, { ceiling: 0, toolCalls: 0 }), null, '0: no limit');
    assert.ok(requestTokens(big, []) > 10_000);
});

test('the limits come from the environment, with a generous default', () => {
    assert.equal(dataTurnCeiling(), 8_000);
    assert.equal(dataTurnToolCalls(), 8);
    process.env.STUDIO_DATA_TURN_CEILING = '0';
    process.env.STUDIO_DATA_TURN_TOOL_CALLS = '3';
    try {
        assert.equal(dataTurnCeiling(), 0);
        assert.equal(dataTurnToolCalls(), 3);
    } finally {
        delete process.env.STUDIO_DATA_TURN_CEILING;
        delete process.env.STUDIO_DATA_TURN_TOOL_CALLS;
    }
});
