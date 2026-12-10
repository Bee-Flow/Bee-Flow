/**
 * A sandbox SESSION (codeSandboxSession.mts): one slot and one isolate for many calls of the same
 * code, with the limits held per call and nothing of the host inside.
 *
 * Run: cd server && node --test automation/codeSandboxSession.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openSession, isBusyError } = require('./codeSandboxSession.mts');
const { isAvailable } = require('./codeSandbox');
const { createSlots, stats } = require('./codeSandboxSlots');

const skip = !isAvailable() && 'isolated-vm is not installed';
const DOUBLE = 'let calls = 0;\nfunction main(inputs) { calls += 1; return { calls, doubled: inputs.rows.map((n) => n * 2) }; }';

test('the code is compiled once and called per batch, in the same isolate', { skip }, async () => {
    const session = await openSession({ code: DOUBLE });
    try {
        assert.deepEqual(await session.run({ rows: [1, 2] }), { calls: 1, doubled: [2, 4] });
        assert.deepEqual(await session.run({ rows: [5] }), { calls: 2, doubled: [10] }, 'state of the first call is still there: one isolate');
    } finally { session.close(); }
});

test('it holds one slot from open to close, and close is safe to call twice', { skip }, async () => {
    const before = stats().running;
    const session = await openSession({ code: DOUBLE, concurrencyKey: 'org-a' });
    assert.equal(stats().running, before + 1);
    await session.run({ rows: [1] });
    assert.equal(stats().running, before + 1, 'a call takes no slot of its own');
    session.close();
    session.close();
    assert.equal(stats().running, before);
    await assert.rejects(() => session.run({ rows: [1] }), /closed/);
});

test('nothing of the host is inside: no ctx, no bridges, no globals of ours', { skip }, async () => {
    const session = await openSession({ code: 'function main() { return [typeof ctx, typeof inputs, typeof require, typeof process, typeof global, Object.keys(globalThis).join(",")]; }' });
    try {
        assert.deepEqual(await session.run({}), ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', '']);
    } finally { session.close(); }
});

test('a syntax error is said in the author\'s own lines, and the slot is given back', { skip }, async () => {
    const before = stats().running;
    await assert.rejects(() => openSession({ code: 'function main() {\n  return {;\n}' }), /Code step error: .*line 2/);
    assert.equal(stats().running, before);
    await assert.rejects(() => openSession({ code: 'const x = 1;' }), /must define main\(inputs\)/);
    assert.equal(stats().running, before);
});

test('the CPU limit holds per call, and the session goes on after a call that hit it', { skip }, async () => {
    const session = await openSession({ code: 'function main(inputs) { if (inputs.spin) { for (;;) {} } return "ok"; }', limits: { cpuMs: 100, wallMs: 5000 } });
    try {
        await assert.rejects(() => session.run({ spin: true }), /exceeded CPU limit \(100ms\)/);
        assert.equal(await session.run({ spin: false }), 'ok');
    } finally { session.close(); }
});

test('a thrown error names the author\'s line; the next call still works', { skip }, async () => {
    const session = await openSession({ code: 'function main(inputs) {\n  if (inputs.bad) throw new Error("no good");\n  return 1;\n}' });
    try {
        await assert.rejects(() => session.run({ bad: true }), /Code step error: no good/);
        assert.equal(await session.run({}), 1);
    } finally { session.close(); }
});

test('a result past the cap is refused inside the isolate, before it is copied out', { skip }, async () => {
    const session = await openSession({ code: 'function main(inputs) { return "x".repeat(inputs.n); }' });
    try {
        assert.equal((await session.run({ n: 10 })).length, 10);
        await assert.rejects(() => session.run({ n: 2 * 1024 * 1024 }), /the most a code step may return is 1024 KB/);
    } finally { session.close(); }
});

test('an isolate that ran out of memory is replaced on the next call, a bounded number of times', { skip }, async () => {
    const session = await openSession({ code: 'function main(inputs) { if (!inputs.grow) return "ok"; const a = []; for (;;) a.push(new Array(1e5).fill(1)); }', limits: { memoryMb: 16, cpuMs: 5000, wallMs: 10_000 } });
    try {
        await assert.rejects(() => session.run({ grow: true }), /Code step/);
        assert.equal(await session.run({ grow: false }), 'ok', 'a fresh isolate, same slot');
        assert.equal(session.rebuilds(), 1);
    } finally { session.close(); }
});

test('a busy server: opening waits and tries again instead of failing, up to slotWaitMs', { skip }, async () => {
    const slots = createSlots({ maxTotal: 1, maxPerKey: 1, maxWaitMs: 20 });
    const held = await slots.acquireSlot({ key: 'other' });
    await assert.rejects(() => openSession({ code: DOUBLE, slots, slotWaitMs: 0 }), (e) => isBusyError(e));
    setTimeout(held, 120);
    const started = Date.now();
    const session = await openSession({ code: DOUBLE, slots, slotWaitMs: 5000 });
    try {
        assert.ok(Date.now() - started >= 100, 'it waited for the slot through several busy answers');
        assert.deepEqual(await session.run({ rows: [3] }), { calls: 1, doubled: [6] });
    } finally { session.close(); }
    assert.equal(slots.stats().running, 0);
});
