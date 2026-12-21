'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { stepMetadata } = require('./reportFields.mts');
const { savedOutcome, keepRound, listTestRuns, getTestRun } = require('./roundHistory.mts');
const { resultOf, diagnostics, explainFailures } = require('./roundReport.mts');

const privateScope = 'Private customer scope: Ada Example, ada@example.test, +1-555-0101';
const privateText = 'Rendered email ada@example.test and account 555-0101';

function report(over = {}) {
    return {
        id: 'test_1', kind: 'action', target: { actionId: 'act_1' }, name: 'Check request',
        status: 'failed', wasStatus: 'passed', revision: 3, coverage: 'confirmed', free: true, ms: 14,
        failures: [], steps: [], scope: privateScope, result: privateText, error: privateText,
        ...over,
    };
}

function ownerDeps({ appUserId = 'owner', app = true, history, canWrite = true, now = 2000, log = [] } = {}) {
    return {
        run: {
            now: () => now,
            getApp: async id => app && id === 'app_1' ? { id, userId: appUserId } : null,
            canWrite: () => canWrite,
        },
        store: () => ({}),
        ...(history === undefined ? {} : { history: () => history }),
        log,
    };
}

test('stored outcomes redact scope, step result/error and free-form or complex expectation values', () => {
    const saved = savedOutcome(report({
        runId: 'run_1', code: 'safe_code',
        failures: [
            { path: 'steps[0].result', op: 'is', expected: privateScope, actual: { email: 'ada@example.test', phone: '+1-555-0101' }, reasonMsg: { key: 'studio_tests.check_failed', text: privateText } },
            { path: 'vars.approved', op: 'is', expected: true, actual: false },
            { path: 'steps[1].status', op: 'is', expected: 'error', actual: 'ok' },
        ],
        steps: [{
            path: 'steps[0].call.steps[1]', kind: 'ai_generate', status: 'error', ms: 8,
            result: { body: privateText }, error: privateScope, code: 'needs_mock', attempts: 2,
            iteration: 4, handled: true, mocked: true,
        }],
    }));
    const wire = JSON.stringify(saved);
    for (const secret of [privateScope, privateText, 'ada@example.test', '+1-555-0101']) assert.ok(!wire.includes(secret), secret);
    assert.equal(saved.detail.failures[0].expected.redacted, true);
    assert.deepEqual(saved.detail.failures[0].actual, { redacted: true, type: 'object' });
    assert.equal(saved.detail.failures[1].expected, true);
    assert.equal(saved.detail.failures[1].actual, false);
    assert.equal(saved.detail.failures[2].expected, 'error');
    assert.equal(saved.detail.failures[2].actual, 'ok');
    assert.deepEqual(saved.detail.steps[0], {
        path: 'steps[0].call.steps[1]', kind: 'ai_generate', status: 'error', code: 'needs_mock',
        ms: 8, attempts: 2, iteration: 4, handled: true, mocked: true,
    });
    assert.equal(saved.detail.scope, undefined);
    assert.equal(saved.detail.result, undefined);
    assert.equal(saved.detail.error, undefined);
});

test('history preserves known counters without retaining arbitrary values that look like counts', () => {
    const result = savedOutcome(report({
        failures: ['sent.count', 'fired', 'vars.account', 'vars.receipt.count', 'rows.orders.count'].map(
            path => ({ path, op: 'eq', expected: 2, actual: 1 }),
        ),
    }));
    const hidden = { redacted: true, type: 'number' };
    assert.deepEqual(result.detail.failures.map(f => f.actual), [1, 1, hidden, hidden, 1]);
});

test('step metadata keeps nested paths and safe fields, while invalid path-like strings are replaced', () => {
    const safe = stepMetadata({
        path: 'steps[0].then[2].call.steps[1]', kind: 'http_request', status: 'refused', code: 'outbound_attempted',
        ms: 5, mocked: true, attempts: 3, iteration: 2, handled: true,
        result: privateText, error: privateScope,
    });
    assert.deepEqual(safe, {
        path: 'steps[0].then[2].call.steps[1]', kind: 'http_request', status: 'refused', code: 'outbound_attempted',
        ms: 5, mocked: true, attempts: 3, iteration: 2, handled: true,
    });
    assert.equal(stepMetadata({ path: privateText, kind: privateText, status: 'ok', code: privateText }).path, 'step');
    assert.equal(stepMetadata({ path: privateText, kind: privateText, status: 'ok', code: privateText }).kind, 'unknown');
});

test('saved history bounds failures and steps and preserves the runner truncation flag', () => {
    const failures = Array.from({ length: 23 }, (_, i) => ({ path: `vars.x${i}`, op: 'is', expected: i, actual: i + 1 }));
    const steps = Array.from({ length: 53 }, (_, i) => ({ path: `steps[${i}]`, kind: 'set_variable', status: 'ok', ms: i }));
    const saved = savedOutcome(report({ failures, steps, stepsTruncated: true }));
    assert.equal(saved.detail.failures.length, 20);
    assert.equal(saved.detail.failuresOmitted, 3);
    assert.equal(saved.detail.steps.length, 50);
    assert.equal(saved.detail.stepsTruncated, true);
    assert.equal(saved.detail.steps[49].path, 'steps[49]');
    assert.equal(savedOutcome(report({ steps: steps.slice(0, 1) })).detail.stepsTruncated, false);
});

test('round persistence falls back cleanly when empty, unavailable, proposal-local or throwing', async () => {
    const base = { run: { now: () => 1800 } };
    const head = { roundId: 'round_1', tier: 'full', verdict: 'failed', summary: { total: 1 } };
    const tests = [report()];
    assert.deepEqual(await keepRound(base, 'app_1', head, tests, 1000), {
        startedAt: new Date(1000).toISOString(), finishedAt: new Date(1800).toISOString(), ms: 800, historyAvailable: false,
    });
    assert.equal((await keepRound({ ...base, history: () => ({ record: async () => true }) }, 'app_1', head, [], 1000)).historyAvailable, false);
    assert.equal((await keepRound({ ...base, history: () => ({ record: async () => true }), recordProposalResult() {} }, 'app_1', head, tests, 1000)).historyAvailable, false);
    const thrown = await keepRound({ ...base, history: () => ({ record: async () => { throw Object.assign(new Error(privateText), { code: 'db_down' }); } }) }, 'app_1', head, tests, 1000);
    assert.equal(thrown.historyAvailable, false);
    assert.equal(thrown.ms, 800);
});

test('history queries enforce names, defaults, bounds, and stable detail pagination', async () => {
    const calls = [];
    const history = {
        list: async (id, query) => { calls.push(['list', id, query]); return { runs: [] }; },
        get: async (id, query) => { calls.push(['get', id, query]); return { roundId: query.roundId, tests: [] }; },
    };
    const deps = ownerDeps({ history });
    assert.equal((await listTestRuns({ appId: 'app_1' }, 'owner', deps)).ok, true);
    assert.deepEqual(calls[0], ['list', 'app_1', { appId: 'app_1', limit: 20, offset: 0 }]);
    assert.equal((await listTestRuns({ appId: 'app_1', testId: 'test_1', limit: 50, offset: 2 }, 'owner', deps)).ok, true);
    assert.deepEqual(calls[1][2], { appId: 'app_1', testId: 'test_1', limit: 50, offset: 2 });
    assert.equal((await getTestRun({ appId: 'app_1', testId: 'test_1' }, 'owner', deps)).ok, true);
    assert.deepEqual(calls[2][2], { appId: 'app_1', testId: 'test_1', limit: 5, offset: 0 });
    assert.equal((await getTestRun({ appId: 'app_1', runId: 'run_1', limit: 10, offset: 1, roundId: 'round_1' }, 'owner', deps)).ok, true);
    assert.deepEqual(calls[3][2], { appId: 'app_1', roundId: 'round_1', runId: 'run_1', limit: 10, offset: 1 });

    for (const [fn, args] of [
        [listTestRuns, { testId: 'bad space' }], [listTestRuns, { unknown: true }],
        [listTestRuns, { limit: 51 }], [listTestRuns, { offset: -1 }],
        [getTestRun, {}], [getTestRun, { runId: privateText }], [getTestRun, { roundId: 'round_1', limit: 11 }],
        [getTestRun, { testId: 'test_1', offset: 1 }],
    ]) assert.ok((await fn({ appId: 'app_1', ...args }, 'owner', deps)).error, JSON.stringify(args));
});

test('saved history is owner-only and reports unavailable or missing data explicitly', async () => {
    const history = { list: async () => ({ runs: [] }), get: async () => null };
    const outsider = await listTestRuns({ appId: 'app_1' }, 'editor', ownerDeps({ appUserId: 'owner', history }));
    assert.equal(outsider.status, 403);
    assert.equal(outsider.code, 'owner_only');
    const noWrite = await listTestRuns({ appId: 'app_1' }, 'owner', ownerDeps({ history, canWrite: false }));
    assert.equal(noWrite.status, 404);
    assert.equal((await listTestRuns({ appId: 'app_1' }, 'owner', ownerDeps())).status, 503);
    const gone = await getTestRun({ appId: 'app_1', roundId: 'round_1' }, 'owner', ownerDeps({ history }));
    assert.equal(gone.status, 404);
    assert.equal(gone.code, 'test_run_not_found');
});

test('round result pointers keep only three valid nested paths and a safe machine code', () => {
    const out = resultOf(report({
        ms: 22, code: 'needs_mock', failures: [
            { path: 'steps[0].call.steps[0].result', expected: privateText },
            { path: 'steps[0].call.steps[1].status' },
            { path: 'vars.approved' },
            { path: privateText },
        ],
    }), 'round_1');
    assert.deepEqual(out, { roundId: 'round_1', ms: 22, paths: ['steps[0].call.steps[0].result', 'steps[0].call.steps[1].status', 'vars.approved'], code: 'needs_mock' });
    assert.equal(resultOf(report({ code: privateText }), 'round_1').code, undefined);
});

test('not_run outcomes remain issues; compact diagnostics shorten values and cap retry ids', () => {
    const tests = Array.from({ length: 55 }, (_, i) => report({
        id: `test_${i}`, status: 'not_run', code: 'stale',
        failures: [{ path: `vars.value${i}`, op: 'is', expected: privateText.repeat(8), actual: privateScope.repeat(8) }],
    }));
    const out = diagnostics(tests, true);
    assert.equal(out.retry.only.length, 50);
    assert.equal(out.retryRemaining, 5);
    assert.equal(out.failures.length < 50, true, 'compact response stops before its byte cap');
    assert.equal(out.failuresOmitted, 55 - out.failures.length);
    assert.equal(out.failures[0].explain.length <= 300, true);
    assert.deepEqual(diagnostics([report({ status: 'not_run', failures: [] })], false).failures[0].status, 'not_run');
    assert.equal(explainFailures(tests).length, 50, 'full diagnostics still use their fixed failure cap');
});
