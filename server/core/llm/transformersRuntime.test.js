/**
 * The in-process CPU models load Transformers.js through
 * ./transformersRuntime.mts, which puts the runtime's switches in place first.
 *
 * Run: cd server && node --test core/llm/transformersRuntime.test.js
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { ORT_TELEMETRY_ENV, applyOnnxRuntimeEnv, loadTransformers } = require('./transformersRuntime.mts');

const before = process.env[ORT_TELEMETRY_ENV];
afterEach(() => {
    if (before === undefined) delete process.env[ORT_TELEMETRY_ENV];
    else process.env[ORT_TELEMETRY_ENV] = before;
});

test('the switch is on when the environment does not set it', () => {
    const env = {};
    applyOnnxRuntimeEnv(env);
    assert.equal(env.ORT_DISABLE_TELEMETRY, '1');
});

test('a value from the environment does not turn it back on', () => {
    for (const given of ['0', 'false', '']) {
        const env = { ORT_DISABLE_TELEMETRY: given };
        applyOnnxRuntimeEnv(env);
        assert.equal(env.ORT_DISABLE_TELEMETRY, '1');
    }
});

test('the switch is in place at the moment the library is imported', async () => {
    delete process.env[ORT_TELEMETRY_ENV];
    let seenAtImport;
    const fake = { pipeline: () => null, env: {} };
    const loaded = await loadTransformers(async () => {
        seenAtImport = process.env[ORT_TELEMETRY_ENV];
        return fake;
    });
    assert.equal(seenAtImport, '1');
    assert.equal(loaded, fake);
});
