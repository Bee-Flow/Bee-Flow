/**
 * The code rules of a run hold one sandbox slot for the whole run, so they ask for it as a
 * long-run session: from a pool of its own, never the slots automation code steps share
 * (automation/codeSandboxSession.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveCodeSession.longRun.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { deriveCode } = require('./deriveCodeSession.mts');

test('the derive session opens as a long-run session', async () => {
    const asked = [];
    const code = deriveCode([{ id: 'dr_code0001', kind: 'code', targets: ['brand'], code: 'function derive(row) { return {}; }' }], {
        open: async (opts) => { asked.push(opts); return { run: async (inputs) => inputs.rows.map(() => ({})), close: () => {}, rebuilds: () => 0 }; },
    });
    try {
        await code.run({ id: 'dr_code0001', targets: ['brand'] }, [{ a: 1 }]);
        assert.equal(asked.length, 1);
        assert.equal(asked[0].longRun, true);
    } finally { code.close(); }
});
