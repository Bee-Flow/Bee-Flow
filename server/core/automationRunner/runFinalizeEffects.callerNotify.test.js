// @typecheck
'use strict';

/**
 * The owner is told that a run by somebody else ended, never what it held: a
 * run on the starter's own connections carries no summary or error text in the
 * owner's notification.
 *
 * Run: node --test core/automationRunner/runFinalizeEffects.callerNotify.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert');
const { notifyRunEnd } = require('./runFinalizeEffects');
after(() => { setImmediate(() => process.exit(process.exitCode || 0)); });

function end(over = {}) {
    return {
        automation: { id: 'a1', title: 'Flow' }, run: { id: 'r1', connectionsMode: null }, firstRunNeedsConfirm: false,
        runStatus: 'success', runErrorObj: null, summary: 'private summary', userSafeError: 'private error',
        triggerKind: 'manual', effectiveMode: 'live', testRun: false, ...over,
    };
}
async function notified(e) {
    const sent = [];
    await notifyRunEnd({ notifyRunEvent: async (a, ev, payload) => { sent.push({ ev, payload }); }, engine: { ApprovalRequiredError: class {} } }, e);
    return sent;
}

test('a caller-mode success and failure reach the owner without the run\'s text', async () => {
    const run = { id: 'r1', connectionsMode: 'caller' };
    const ok = await notified(end({ run }));
    assert.strictEqual(ok[0].ev, 'onSuccess');
    assert.strictEqual(ok[0].payload.message, '');
    const bad = await notified(end({ run, runStatus: 'error' }));
    assert.strictEqual(bad[0].ev, 'onError');
    assert.ok(!JSON.stringify(bad).includes('private'));
});

test('an ordinary run still carries them', async () => {
    const ok = await notified(end());
    assert.strictEqual(ok[0].payload.message, 'private summary');
    const bad = await notified(end({ runStatus: 'error' }));
    assert.strictEqual(bad[0].payload.message, 'private error');
});

// ── The colleague who started the run hears how it ended, not only the owner ──

async function starterBells(e) {
    const bells = [];
    await notifyRunEnd({
        notifyRunEvent: async () => {}, engine: { ApprovalRequiredError: class {} },
        createBell: async (n) => { bells.push(n); },
    }, e);
    return bells;
}

test('a failed run started by a colleague tells that colleague why', async () => {
    const bells = await starterBells(end({ run: { id: 'r1', startedByUserId: 'colleague' }, automation: { id: 'a1', title: 'Escalate', userId: 'owner' }, runStatus: 'error' }));
    assert.strictEqual(bells.length, 1);
    assert.strictEqual(bells[0].userId, 'colleague');
    assert.strictEqual(bells[0].message, 'private error');
});

test('a success is only announced to the starter when it finished later (after a wait); the owner\'s own runs never', async () => {
    const colleagueRun = { id: 'r1', startedByUserId: 'colleague' };
    const automation = { id: 'a1', title: 'Escalate', userId: 'owner' };
    assert.strictEqual((await starterBells(end({ run: colleagueRun, automation }))).length, 0, 'the agent already said it was done');
    assert.strictEqual((await starterBells(end({ run: colleagueRun, automation, resumed: true })))[0].userId, 'colleague');
    assert.strictEqual((await starterBells(end({ run: { id: 'r1', startedByUserId: 'owner' }, automation, runStatus: 'error' }))).length, 0);
    assert.strictEqual((await starterBells(end({ run: colleagueRun, automation, runStatus: 'error', testRun: true }))).length, 0);
});

test('a partial live run reaches error policy and the starter, without input, output or error details', async () => {
    const partial = end({ runStatus: 'partial', run: { id: 'r1', connectionsMode: 'caller', startedByUserId: 'colleague' } });
    const bell = await starterBells(partial);
    assert.strictEqual(bell.length, 1);
    assert.strictEqual(bell[0].words.title.id, 'automation_notice.partial_title');
    const run = { id: 'r1', connectionsMode: 'caller' };
    const events = await notified({ ...partial, run });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].ev, 'onError');
    assert.strictEqual(events[0].payload.code, 'automation.notify.partial');
    assert.ok(!JSON.stringify([bell, events]).includes('private'));
    assert.deepStrictEqual(await notified({ ...partial, run, testRun: true }), []);
    assert.deepStrictEqual(await notified({ ...partial, run, effectiveMode: 'dry_run' }), []);
    assert.deepStrictEqual(await starterBells({ ...partial, effectiveMode: 'dry_run' }), []);
});
