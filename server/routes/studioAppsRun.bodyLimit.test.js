/**
 * The body limit of the signed-in action routes (routes/studioAppsRun.js with the background
 * routes, routes/studioAppBrowse.js; appStudio/runBodyLimit.mts): 1 MB by default, raised or
 * switched off with STUDIO_APP_RUN_BODY_BYTES, and a refusal that names the part that is too big
 * with both sizes. Over HTTP behind the app-level 20 MB parser, as in production. The guard runs
 * before the app is looked up, so a body that fits goes on to the 404 of an app that does not
 * exist, and a refused one never reaches the database.
 *
 * Run: cd server && node --test routes/studioAppsRun.bodyLimit.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testUtils/routeHarness');

const { db, api } = h.routeUnderTest(test, '/api/studio-apps', () => [require('./studioAppsRun'), require('./studioAppBrowse')]);

const KB = 1024;
const MB = 1024 * 1024;
const post = (path, body) => api.call('POST', `/api/studio-apps/app1/actions/a1${path}`, { body });
const stepWith = (bytes) => ({ stepIndex: 0, formValues: {}, vars: { small: 1, rows: 'x'.repeat(bytes) } });
const overhead = Buffer.byteLength(JSON.stringify(stepWith(0)), 'utf8');

const SAVED = process.env.STUDIO_APP_RUN_BODY_BYTES;
test.afterEach(() => {
    if (SAVED === undefined) delete process.env.STUDIO_APP_RUN_BODY_BYTES; else process.env.STUDIO_APP_RUN_BODY_BYTES = SAVED;
});

test('default 1 MB: a step body just under goes on, just over is a 413 that names the variable and both sizes', async () => {
    delete process.env.STUDIO_APP_RUN_BODY_BYTES;
    const under = await post('/step', stepWith(MB - overhead));
    assert.equal(under.status, 404, under.text);
    db.reset();
    const over = await post('/step', stepWith(MB - overhead + 1));
    assert.equal(over.status, 413);
    assert.deepEqual({ ...over.body, bytes: undefined }, {
        error: 'The variable "rows" is 1 MB; an action can send at most 1 MB. Load long lists inside the action with a query instead of keeping them in a variable.',
        code: 'body_too_large', part: 'vars', name: 'rows', bytes: undefined, total: MB + 1, limit: MB,
    });
    assert.deepEqual(db.queries, [], 'a refused body never reaches the database');
});

test('the same limit on a background start, a run and a browse step', async () => {
    delete process.env.STUDIO_APP_RUN_BODY_BYTES;
    const big = { formValues: { notes: 'y'.repeat(MB + KB) } };
    for (const path of ['/background', '/run', '/step/stream']) {
        const res = await post(path, path === '/step/stream' ? { stepIndex: 0, ...big } : big);
        assert.equal(res.status, 413, `${path}: ${res.text}`);
        assert.equal(res.body.code, 'body_too_large');
        assert.match(res.body.error, /^The form field "notes" is 1 MB; an action can send at most 1 MB\.$/);
    }
});

test('a raised limit and 0 let a 2 MB step through; a lowered one refuses 70 KB', async () => {
    for (const value of [String(4 * MB), '0']) {
        process.env.STUDIO_APP_RUN_BODY_BYTES = value;
        assert.equal((await post('/step', stepWith(2 * MB))).status, 404, `limit ${value}`);
    }
    process.env.STUDIO_APP_RUN_BODY_BYTES = String(64 * KB);
    const over = await post('/step', stepWith(70 * KB));
    assert.equal(over.status, 413);
    assert.match(over.body.error, /^The variable "rows" is 70 KB; an action can send at most 64 KB\./);
});
