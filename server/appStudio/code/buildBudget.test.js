'use strict';
/**
 * The per-person build budget (./buildBudget.mts): a build and the trial check before a data-model
 * save each take one compiler run from STUDIO_APP_CODE_BUILDS_PER_MINUTE.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/buildBudget.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.STUDIO_APP_CODE_BUILDS_PER_MINUTE = '2';
const { buildRefusal, codeBuildBudget } = require('./buildBudget.mts');

test('past the budget a build is refused with a sentence; another person keeps their own budget', async () => {
    assert.equal(await buildRefusal('u_a'), null);
    assert.equal(await buildRefusal('u_a'), null);
    assert.match(await buildRefusal('u_a'), /2 builds a minute \(STUDIO_APP_CODE_BUILDS_PER_MINUTE\)/);
    assert.equal(await buildRefusal('u_b'), null);
    assert.equal(await buildRefusal(null), null, 'work without a person is not charged');
});

test('the route takes from the same bucket: past it a 429 with Retry-After', async () => {
    const answered = {};
    const res = {
        set(name, value) { answered[name] = value; return res; },
        status(code) { answered.status = code; return { json(body) { answered.body = body; } }; },
    };
    let passed = false;
    await new Promise((resolve) => {
        codeBuildBudget({ session: { user: { id: 'u_a' } } }, res, () => { passed = true; resolve(); });
        setImmediate(resolve);
    });
    assert.equal(passed, false);
    assert.equal(answered.status, 429);
    assert.ok(Number(answered['Retry-After']) >= 1);
    assert.equal(codeBuildBudget.limiterName, 'studio-app-code-build');
});
