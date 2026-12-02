/**
 * The body limit of a PUBLIC app page's step (routes/studioAppPublic.js): tighter than the
 * signed-in action routes (STUDIO_APP_PUBLIC_RUN_BODY_BYTES, 256 KB by default), answered with
 * the same 413 that names the part that is too big.
 *
 * Run: cd server && node --test routes/studioAppPublic.bodyLimit.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testUtils/routeHarness');
const { issueVisitorToken } = require('../auth/publicShareToken');

const definition = {
    schemaVersion: 2,
    publicAccess: { entryScreenId: 'scr_1', screenIds: ['scr_1'] },
    screens: [{ id: 'scr_1', name: 'Request', sections: [{ id: 'sec_1', children: [
        { id: 'btn_1', type: 'button', props: { label: 'Send' }, onClick: 'act_send' },
    ] }] }],
    actions: { act_send: { kind: 'sequence', steps: [{ kind: 'create_record', tableId: 'tbl_x', values: {} }] } },
};

const stepCalls = [];
const { api } = h.routeUnderTest(test, '/api/public-app', () => {
    const studioAppStore = require('../stores/studioAppStore');
    const studioAppDataStore = require('../stores/studioAppDataStore');
    const actionExecutor = require('../appStudio/actionExecutor');
    test.mock.method(studioAppStore, 'getPublicPage', async () => ({ appId: 'app1' }));
    test.mock.method(studioAppStore, 'getStudioApp', async () => ({ id: 'app1', userId: 'owner', isPublished: true, publishedDefinition: definition }));
    test.mock.method(studioAppDataStore, 'getDataModel', async () => ({ model: { modelVersion: 1, tables: [] } }));
    test.mock.method(actionExecutor, 'executeDataStep', async (_app, _model, step, ctx) => {
        stepCalls.push({ step, ctx });
        return { ok: true, result: { id: 'rec_1' } };
    });
    return require('./studioAppPublic');
}, { gates: false, user: null });

const PAGE = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6';
const visitor = { authorization: `Bearer ${issueVisitorToken({ pageToken: PAGE, appId: 'app1', viewerId: 'anon:1' })}` };
const step = (vars) => api.call('POST', `/api/public-app/${PAGE}/actions/act_send/step`, { body: { stepIndex: 0, formValues: {}, vars }, headers: visitor });

const SAVED = { run: process.env.STUDIO_APP_RUN_BODY_BYTES, pub: process.env.STUDIO_APP_PUBLIC_RUN_BODY_BYTES };
test.afterEach(() => {
    stepCalls.length = 0;
    for (const [name, value] of [['STUDIO_APP_RUN_BODY_BYTES', SAVED.run], ['STUDIO_APP_PUBLIC_RUN_BODY_BYTES', SAVED.pub]]) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
});

test('a public step takes 200 KB but not 300 KB by default (tighter than the 1 MB signed in)', async () => {
    delete process.env.STUDIO_APP_RUN_BODY_BYTES;
    delete process.env.STUDIO_APP_PUBLIC_RUN_BODY_BYTES;
    const fits = await step({ notes: 'x'.repeat(200 * 1024) });
    assert.equal(fits.status, 200, fits.text);
    const tooBig = await step({ notes: 'x'.repeat(300 * 1024) });
    assert.equal(tooBig.status, 413);
    assert.equal(tooBig.body.code, 'body_too_large');
    assert.equal(tooBig.body.name, 'notes');
    assert.equal(tooBig.body.limit, 256 * 1024);
    assert.match(tooBig.body.error, /^The variable "notes" is 300 KB; an action can send at most 256 KB\./);
    assert.equal(stepCalls.length, 1);
});

test('the public limit follows its own setting, never above the signed-in one', async () => {
    process.env.STUDIO_APP_PUBLIC_RUN_BODY_BYTES = String(2 * 1024 * 1024);
    process.env.STUDIO_APP_RUN_BODY_BYTES = String(512 * 1024);
    assert.equal((await step({ notes: 'x'.repeat(400 * 1024) })).status, 200);
    const over = await step({ notes: 'x'.repeat(600 * 1024) });
    assert.equal(over.status, 413);
    assert.equal(over.body.limit, 512 * 1024);
});
