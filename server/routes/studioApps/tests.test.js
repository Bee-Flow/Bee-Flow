/**
 * The Tests tab routes (routes/studioApps/tests.mts): thin over appTests/runTests.mts. What
 * each route passes on, what a refusal becomes, and that the module decides who runs the tests.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/tests.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../testUtils/routeHarness');
const { makeTestsRouter } = require('./tests.mts');

const OWNER = { ...h.USER, id: 'owner' };
const EDITOR = { ...h.USER, id: 'editor' };
const pass = (_req, _res, next) => next();

function fakeTests() {
    const calls = [];
    const note = (name) => (...args) => { calls.push([name, ...args.slice(0, -1)]); };
    const tests = {
        calls,
        editableApp: async (_d, appId, userId) => (appId === 'app1' && (userId === 'owner' || userId === 'editor')
            ? { id: appId, userId: 'owner' } : { error: 'App not found', status: 404 }),
        listTests: async (...args) => { note('list')(...args); return { tests: [], summary: { total: 0 } }; },
        readTest: async (appId, testId) => {
            if (testId !== 't1') return { error: 'No such test', status: 404 };
            return { test: { id: 't1', kind: 'action', target: { actionId: 'a1' }, name: 'sends', appId } };
        },
        // (args, userId, deps, actor): kept whole, the actor is the point.
        upsertTest: async (...args) => { calls.push(['upsert', ...args]); return { ok: true, saved: args[0].name === 'new' ? 'created' : 'revised' }; },
        runTests: async (...args) => { note('run')(...args); return { ok: true, summary: { passed: 0 } }; },
        confirmTest: async (...args) => { note('confirm')(...args); return { ok: true }; },
        removeTest: async (...args) => { note('remove')(...args); return { ok: true, removed: true }; },
    };
    return tests;
}

function serveWith(tests, extra = {}) {
    return h.serve('/api/studio-apps', makeTestsRouter({
        ...extra,
        requireAuth: pass,
        requireManageApps: pass,
        gateOwnedApp: pass,
        tests: () => tests,
        testDeps: () => ({}),
        userOf: (req) => req.session.user.id,
    }), { user: OWNER });
}

test('the list passes the app, the filters and the caller on', async (t) => {
    const tests = fakeTests();
    const api = serveWith(tests);
    t.after(api.close);
    const res = await api.call('GET', '/api/studio-apps/app1/tests?kind=action&status=failed');
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(tests.calls[0], ['list', { appId: 'app1', kind: 'action', status: 'failed' }, 'owner']);
});

test('a filter outside the vocabulary is refused by name', async (t) => {
    const api = serveWith(fakeTests());
    t.after(api.close);
    h.assertRefused(assert, await api.call('GET', '/api/studio-apps/app1/tests?status=green'), 'query.status');
});

test('writing a test answers 201 when it is new and 200 for a new revision, saved as the person', async (t) => {
    const tests = fakeTests();
    const api = serveWith(tests);
    t.after(api.close);
    const body = { kind: 'action', target: { actionId: 'a1' }, spec: { expect: [{ path: 'sent.length', op: 'eq', value: 1 }] } };
    assert.equal((await api.call('POST', '/api/studio-apps/app1/tests', { body: { ...body, name: 'new' } })).status, 201);
    assert.equal((await api.call('POST', '/api/studio-apps/app1/tests', { body: { ...body, name: 'old' } })).status, 200);
    const [, args, user, , actor] = tests.calls[0];
    assert.equal(args.appId, 'app1');
    assert.equal(user, 'owner');
    assert.equal(actor, 'person');
});

test('a test without a name is refused before the module is asked', async (t) => {
    const tests = fakeTests();
    const api = serveWith(tests);
    t.after(api.close);
    const res = await api.call('POST', '/api/studio-apps/app1/tests', { body: { kind: 'action', target: { actionId: 'a1' }, spec: {} } });
    h.assertRefused(assert, res, 'body.name');
    assert.deepEqual(tests.calls, []);
});

test('a new revision keeps the kind, target and name of the test it revises', async (t) => {
    const tests = fakeTests();
    const api = serveWith(tests);
    t.after(api.close);
    const res = await api.call('PUT', '/api/studio-apps/app1/tests/t1', { body: { spec: { expect: [] }, intent: 'It sends one mail.' } });
    assert.equal(res.status, 200, res.text);
    const [, args] = tests.calls[0];
    assert.deepEqual({ kind: args.kind, target: args.target, name: args.name, intent: args.intent }, { kind: 'action', target: { actionId: 'a1' }, name: 'sends', intent: 'It sends one mail.' });
    assert.equal((await api.call('PUT', '/api/studio-apps/app1/tests/t9', { body: { spec: {} } })).status, 404);
});

test('the module decides who runs: the route passes every caller on and keeps the code of a refusal', async (t) => {
    const tests = fakeTests();
    tests.runTests = async (args, userId) => {
        tests.calls.push(['run', args, userId]);
        if (userId === 'someone') return { error: 'App not found', status: 404 };
        // A server without a test copy: a run acts as the owner, so only the owner runs.
        if (userId === 'editor' && args.only) return { error: 'Only the owner runs the tests of this app on this server.', status: 403, code: 'owner_only' };
        return { ok: true, summary: { passed: 0 } };
    };
    const api = serveWith(tests);
    t.after(api.close);
    const owner = await api.call('POST', '/api/studio-apps/app1/tests/run', { body: { only: ['sends'] } });
    assert.equal(owner.status, 200, owner.text);
    assert.deepEqual(tests.calls[0], ['run', { appId: 'app1', only: ['sends'] }, 'owner']);
    // A builder runs the tests in the test copy, where nothing acts as the owner.
    const builder = await api.call('POST', '/api/studio-apps/app1/tests/run', { body: {}, user: EDITOR });
    assert.equal(builder.status, 200, builder.text);
    const editor = await api.call('POST', '/api/studio-apps/app1/tests/run', { body: { only: ['sends'] }, user: EDITOR });
    assert.equal(editor.status, 403);
    assert.equal(editor.body.code, 'owner_only');
    const stranger = await api.call('POST', '/api/studio-apps/app1/tests/run', { body: {}, user: { ...h.USER, id: 'someone' } });
    assert.equal(stranger.status, 404);
    assert.equal(stranger.body.code, 'not_found');
});

test('a run of every test goes through the check as its round; a run of some tests does not', async (t) => {
    const tests = fakeTests();
    const rounds = [];
    const api = serveWith(tests, { asRound: async (appId, actorId, run) => { rounds.push([appId, actorId]); return run(); } });
    t.after(api.close);
    assert.equal((await api.call('POST', '/api/studio-apps/app1/tests/run', { body: { tier: 'full' } })).status, 200);
    assert.deepEqual(rounds, [['app1', 'owner']]);
    assert.deepEqual(tests.calls[0], ['run', { appId: 'app1', tier: 'full' }, 'owner']);
    assert.equal((await api.call('POST', '/api/studio-apps/app1/tests/run', { body: { tier: 'full', only: ['sends'] } })).status, 200);
    assert.equal(rounds.length, 1, 'a run of some tests is not the round of the version');
    assert.equal(tests.calls.length, 2);
});

test('confirming needs one sentence; removing passes the test id on; a refusal keeps its status', async (t) => {
    const tests = fakeTests();
    const api = serveWith(tests);
    t.after(api.close);
    h.assertRefused(assert, await api.call('POST', '/api/studio-apps/app1/tests/t1/confirm', { body: {} }), 'body.intent');
    assert.equal((await api.call('POST', '/api/studio-apps/app1/tests/t1/confirm', { body: { intent: 'It sends one mail.' } })).status, 200);
    assert.deepEqual(tests.calls[0], ['confirm', 'app1', 't1', 'It sends one mail.', 'owner']);
    assert.equal((await api.call('DELETE', '/api/studio-apps/app1/tests/t1')).status, 200);
    assert.deepEqual(tests.calls[1], ['remove', 'app1', 't1', 'owner']);
    const missing = await api.call('GET', '/api/studio-apps/app1/tests/t9');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, 'not_found');
});

test('a refusal with a key carries it and its values, so the Tests tab says it in the person\'s language', async (t) => {
    const tests = fakeTests();
    tests.upsertTest = async () => ({ error: 'scope.value is not something a run can start with.', key: 'studio_tests.err_scope_key', values: { key: 'value', known: 'vars' } });
    const api = serveWith(tests);
    t.after(api.close);
    const res = await api.call('POST', '/api/studio-apps/app1/tests', { body: { kind: 'action', target: { actionId: 'a1' }, name: 'n', spec: { scope: { value: 1 } } } });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.details, { key: 'studio_tests.err_scope_key', values: { key: 'value', known: 'vars' } });
});
