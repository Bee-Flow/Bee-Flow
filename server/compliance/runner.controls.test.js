// These isolated requests must not open the cross-replica permissions subscriber.
delete process.env.REDIS_URL;

const { test, mock, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');

const checks = new Map();
const fakeRegistry = {
    register: check => checks.set(check.id, check),
    get: id => checks.get(id),
    getAll: () => [...checks.values()],
};
const store = { results: [], snapshots: [] };
let controls, activeSet;
const registry = require('./registry');
const records = require('../stores/complianceStore');
mock.method(registry, 'get', fakeRegistry.get);
mock.method(registry, 'getAll', fakeRegistry.getAll);
mock.method(require('./frameworkPolicy'), 'activeRegulations', async () =>
    Object.assign(new Set(controls.enabled ? activeSet : []), { scopeRevision: controls.scope_revision }));
mock.method(require('./custom/runner'), 'runAll', async () => ({
    rows: [{ check_id: 'CUSTOM-POLICY-1', regulation: 'CUSTOM', severity: 'high', status: 'pass' }],
    scores: { 'custom:policy': 100 },
}));
mock.method(records, 'getControls', async () => controls);
mock.method(records, 'recordCheckResult', async row => store.results.push(row));
mock.method(records, 'recordScoreSnapshot', async row => store.snapshots.push(row));
mock.method(records, 'addEvidence', async () => {});
const runner = require('./runner');
after(async () => { mock.restoreAll(); await require('../db').disconnectRedis(); });

beforeEach(() => {
    controls = { enabled: true, scope_revision: null };
    activeSet = new Set(['GDPR']);
    checks.clear();
    store.results.length = 0;
    store.snapshots.length = 0;
});

function check(id, regulation, overrides) {
    return { id, regulation, article: '1', severity: 'high', ...overrides };
}

test('a shared ISO assessment cannot switch on security.txt after the host loses CRA', async t => {
    const id = 'CRA-AnnexI-II5-disclosure-policy';
    const previous = process.env.SECURITY_TXT_POLICY_ORG_ID;
    process.env.SECURITY_TXT_POLICY_ORG_ID = 'org-a';
    t.after(() => {
        if (previous === undefined) delete process.env.SECURITY_TXT_POLICY_ORG_ID;
        else process.env.SECURITY_TXT_POLICY_ORG_ID = previous;
    });
    let writes = 0;
    fakeRegistry.register(check(id, 'CRA', {
        frameworks: [{ regulation: 'ISO27001', ref: 'A.5.24' }],
        autoFix: async () => { writes++; },
    }));
    activeSet = new Set(['ISO27001']);
    await assert.rejects(() => runner.autoFix('org-a', id), { code: 'framework_disabled', regulation: 'CRA' });
    assert.equal(writes, 0);
});

test('shared AI participation runs once with GDPR paused and counts in each active mapped framework', async () => {
    const id = 'GDPR-Art35-project-ai-participation';
    const calls = [];
    fakeRegistry.register(check(id, 'GDPR', {
        scope: 'per-source',
        frameworks: [{ regulation: 'GDPR', ref: '35' }, { regulation: 'AIA', ref: '26' }],
        listSubjects: async () => [{ id: 'chat-a' }, { id: 'chat-b' }],
        evaluate: async (_org, subject) => { calls.push(subject.id); return { status: 'pass' }; },
    }));
    activeSet = new Set(['AIA']);
    assert.equal((await runner.runAll('org-a')).length, 2);
    assert.deepStrictEqual(calls, ['chat-a', 'chat-b']);
    assert.deepStrictEqual(store.results[0].measured_regulations, ['AIA']);
    assert.equal(store.snapshots[0].scores.aia, 100);
    assert.equal(store.snapshots[0].gdpr_score, null);
    activeSet.add('GDPR');
    assert.equal((await runner.runAll('org-a')).length, 2);
    assert.deepStrictEqual(calls, ['chat-a', 'chat-b', 'chat-a', 'chat-b']);
    assert.equal(store.snapshots[1].gdpr_score, 100);
    assert.equal(store.snapshots[1].pass, 2);
    activeSet.clear();
    assert.deepStrictEqual(await runner.runAll('org-a'), []);
    assert.equal(calls.length, 4);
});

test('pausing mid sweep stops later checks and leaves the finished result in its original scope', async () => {
    fakeRegistry.register(check('GDPR-first', 'GDPR', {
        evaluate: async () => {
            controls = { enabled: false, scope_revision: 'paused' };
            return { status: 'pass' };
        },
    }));
    fakeRegistry.register(check('GDPR-second', 'GDPR', { evaluate: async () => assert.fail('new check began after pause') }));
    assert.deepStrictEqual(await runner.runAll('org-a'), []);
    assert.equal(store.results.length, 1);
    assert.equal(store.results[0].scope_revision, null);
    assert.deepStrictEqual(store.snapshots, []);
    await assert.rejects(() => runner.runOne('org-a', 'GDPR-first'), runner.FrameworkDisabledError);
    assert.deepStrictEqual(await runner.runForSubject('org-a', ['chat-a']), []);
});

test('a custom-only sweep records both the umbrella and individual framework scores', async () => {
    activeSet = new Set(['CUSTOM']);
    await runner.runAll('org-a');
    assert.deepEqual(store.snapshots[0].scores, { custom: 100, 'custom:policy': 100 });
    assert.equal(store.snapshots[0].overall_score, 100);
});
