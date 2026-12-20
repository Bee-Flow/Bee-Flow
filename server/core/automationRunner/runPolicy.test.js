/**
 * definition.runPolicy — the save-path sanitiser and the runner's resolver.
 *
 * Run: cd server && node --test core/automationRunner/runPolicy.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const {
    sanitizeRunPolicy, withSanitizedRunPolicy, resolveRunPolicy, stepRetryFor, runTimeoutMsFor,
} = require('./runPolicy');

test('a complete, valid policy passes through; unknown keys are dropped', () => {
    const { value, errors } = sanitizeRunPolicy({
        retry: { max: 2, then: 'stop_notify', extra: 1 }, maxDurationMin: 30, concurrency: 'parallel', retentionDays: 90, bogus: true,
    });
    assert.deepStrictEqual(errors, []);
    assert.deepStrictEqual(value, { retry: { max: 2, then: 'stop_notify' }, maxDurationMin: 30, concurrency: 'parallel', retentionDays: 90 });
});

test('every out-of-range or mistyped field is an error naming it', () => {
    const { value, errors } = sanitizeRunPolicy({
        retry: { max: 6, then: 'retry_forever' }, maxDurationMin: 0, concurrency: 'many', retentionDays: 3,
    });
    assert.strictEqual(value, undefined);
    assert.deepStrictEqual(errors.map(e => e.path).sort(), [
        'runPolicy.concurrency', 'runPolicy.maxDurationMin', 'runPolicy.retentionDays', 'runPolicy.retry.max', 'runPolicy.retry.then',
    ]);
    assert.ok(errors.every(e => e.code === 'run_policy.invalid' && e.severity === 'error' && e.message));
    assert.strictEqual(sanitizeRunPolicy({ maxDurationMin: 61 }).errors.length, 1);
    assert.strictEqual(sanitizeRunPolicy({ maxDurationMin: 2.5 }).errors.length, 1, 'whole minutes only');
    assert.strictEqual(sanitizeRunPolicy({ retentionDays: 366 }).errors.length, 1);
    assert.strictEqual(sanitizeRunPolicy('fast').errors.length, 1);
    assert.strictEqual(sanitizeRunPolicy([]).errors.length, 1);
});

test('the bounds themselves are allowed', () => {
    for (const p of [{ retry: { max: 0 } }, { retry: { max: 5 } }, { maxDurationMin: 1 }, { maxDurationMin: 60 }, { retentionDays: 7 }, { retentionDays: 365 }]) {
        assert.deepStrictEqual(sanitizeRunPolicy(p).errors, [], JSON.stringify(p));
    }
});

test('no policy is no policy; nulls mean "default"', () => {
    assert.deepStrictEqual(sanitizeRunPolicy(undefined), { value: undefined, errors: [] });
    assert.deepStrictEqual(sanitizeRunPolicy(null), { value: undefined, errors: [] });
    assert.deepStrictEqual(sanitizeRunPolicy({ maxDurationMin: null, retry: null }).value, {});
});

test('withSanitizedRunPolicy cleans the definition and leaves others untouched', () => {
    const def = { steps: [], runPolicy: { concurrency: 'serial', junk: 1 } };
    const out = withSanitizedRunPolicy(def);
    assert.deepStrictEqual(out.definition.runPolicy, { concurrency: 'serial' });
    assert.notStrictEqual(out.definition, def);
    const plain = { steps: [] };
    assert.strictEqual(withSanitizedRunPolicy(plain).definition, plain);
    const bad = withSanitizedRunPolicy({ runPolicy: { retry: { max: 9 } } });
    assert.strictEqual(bad.errors.length, 1);
    assert.ok(!('runPolicy' in withSanitizedRunPolicy({ runPolicy: null }).definition));
});

test('resolveRunPolicy always hands the runner a complete, in-range policy', () => {
    assert.deepStrictEqual(resolveRunPolicy({}), { retry: { max: 0, then: 'stop_notify' }, maxDurationMin: null, concurrency: 'serial', retentionDays: null, connections: 'owner' });
    assert.deepStrictEqual(resolveRunPolicy(null).concurrency, 'serial');
    const odd = resolveRunPolicy({ runPolicy: { retry: { max: 50, then: '?' }, maxDurationMin: 999, concurrency: 'x', retentionDays: 1 } });
    assert.deepStrictEqual(odd, { retry: { max: 5, then: 'stop_notify' }, maxDurationMin: 60, concurrency: 'serial', retentionDays: 7, connections: 'owner' });
});

test('a step\'s own retry wins over the automation default', () => {
    const policy = resolveRunPolicy({ runPolicy: { retry: { max: 2 } } });
    assert.deepStrictEqual(stepRetryFor({ id: 's' }, policy), { max: 2 });
    assert.deepStrictEqual(stepRetryFor({ id: 's', retry: { max: 1, backoffMs: 10 } }, policy), { max: 1, backoffMs: 10 });
    assert.strictEqual(stepRetryFor({ id: 's' }, resolveRunPolicy({})), null);
});

test('maxDurationMin becomes the run timeout in ms', () => {
    assert.strictEqual(runTimeoutMsFor(resolveRunPolicy({ runPolicy: { maxDurationMin: 30 } })), 1_800_000);
    assert.strictEqual(runTimeoutMsFor(resolveRunPolicy({})), null);
});

test('connections: "owner" (default) or "caller"; anything else is an error, a missing key is the owner', () => {
    assert.deepStrictEqual(sanitizeRunPolicy({ connections: 'caller' }), { value: { connections: 'caller' }, errors: [] });
    assert.deepStrictEqual(sanitizeRunPolicy({ connections: 'owner' }).value, { connections: 'owner' });
    const bad = sanitizeRunPolicy({ connections: 'everyone' });
    assert.strictEqual(bad.value, undefined);
    assert.deepStrictEqual(bad.errors.map(e => e.path), ['runPolicy.connections']);
    assert.strictEqual(resolveRunPolicy({}).connections, 'owner');
    assert.strictEqual(resolveRunPolicy({ runPolicy: { connections: 'caller' } }).connections, 'caller');
    // A stored value the resolver does not know can never widen: it reads as the default.
    assert.strictEqual(resolveRunPolicy({ runPolicy: { connections: 'x' } }).connections, 'owner');
});

test('an automation an agent starts runs in parallel unless it says otherwise', () => {
    assert.strictEqual(resolveRunPolicy({ trigger: { kind: 'agent_call' } }).concurrency, 'parallel');
    assert.strictEqual(resolveRunPolicy({ trigger: { kind: 'agent_call' }, runPolicy: { concurrency: 'serial' } }).concurrency, 'serial');
    assert.strictEqual(resolveRunPolicy({ trigger: { kind: 'schedule' } }).concurrency, 'serial');
});

test('caps production runs only for parallel mode and preserves unlimited legacy settings', () => {
    const cap = runPolicy => resolveRunPolicy({ runPolicy }).maxConcurrentRuns;
    for (const bad of [0, -2, 101, 2.5, '3', true]) {
        assert.equal(sanitizeRunPolicy({ maxConcurrentRuns: bad }).errors[0].path, 'runPolicy.maxConcurrentRuns');
    }
    for (const n of [1, 3, 100]) {
        const policy = { concurrency: 'parallel', maxConcurrentRuns: n };
        assert.deepEqual(sanitizeRunPolicy(policy).value, policy);
        assert.equal(cap(policy), n);
        assert.equal(cap({ concurrency: 'serial', maxConcurrentRuns: n }), undefined);
    }
    assert.equal(cap({ concurrency: 'parallel' }), undefined);
    assert.equal(cap({ concurrency: 'parallel', maxConcurrentRuns: null }), undefined);
    assert.equal(resolveRunPolicy({ trigger: { kind: 'agent_call' }, runPolicy: { maxConcurrentRuns: 6 } }).maxConcurrentRuns, 6);
});
