'use strict';
/**
 * A builder call after which app code reaches more (a code event that newly sends data out of
 * Bee Flow, a component made public) is undone and held for the user's confirmation
 * (heldCode.mts holdCodeWidening); a call that widens nothing runs as it is.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioBuilder/heldCodeChanges.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { runBuilderCall, readConfirmation, APPLY } = require('./heldChanges.mts');
const { timelineApp } = require('../../../appStudio/code/code.testkit.mts');

const ACTIONS = {
    act_local: { kind: 'sequence', steps: [{ kind: 'toast', message: 'ok' }] },
    act_mail: { kind: 'sequence', steps: [{ kind: 'send_email', to: 'desk@example.test', subject: 'x', body: 'y' }] },
};
const BASE = timelineApp([{ id: 'cmp_a0000001', events: { approve: 'act_local' } }], { actions: ACTIONS });
const turn = () => ({ heldChange: null, toolCallCount: 0, mutatingToolCalls: 0, builtThisTurn: false, persistBroken: false });
/** A fake builder call that wires the instance's approve event to `actionId`. */
const wireTo = (actionId) => async (_name, _args, wrap) => {
    const def = structuredClone(wrap.def);
    def.screens[0].sections[0].children[0].props.events = { approve: actionId };
    wrap.def = def;
    return { ok: true };
};

test('a call that makes a code event send mail is undone and waits for the user', async () => {
    const sent = [];
    const t = turn();
    const ctx = { draftWrap: { def: structuredClone(BASE) }, send: (e, d) => sent.push([e, d]) };
    const args = { nodeId: 'cmp_a0000001', event: 'approve', actionId: 'act_mail' };
    const result = await runBuilderCall('app_bind_action', args, t, ctx, wireTo('act_mail'));
    assert.match(result.error, /Not applied yet/);
    assert.equal(ctx.draftWrap.def.screens[0].sections[0].children[0].props.events.approve, 'act_local', 'undone');
    assert.equal(t.heldChange.name, 'app_bind_action');
    assert.match(t.heldChange.widens[0], /send_email/);
    assert.equal(sent[0][0], 'review_questions');
    const card = sent[0][1].questions[0];
    const read = readConfirmation(t.heldChange, `Q: ${card.prompt}\nA: ${APPLY}`);
    assert.equal(read.confirmed, true, 'the held call survives the session snapshot and runs on "apply"');
});

test('a call that keeps code inside Bee Flow runs at once', async () => {
    const t = turn();
    const ctx = { draftWrap: { def: structuredClone(BASE) }, send: () => {} };
    const local = { ...ACTIONS, act_other: ACTIONS.act_local };
    ctx.draftWrap.def.actions = local;
    const result = await runBuilderCall('app_bind_action', {}, t, ctx, wireTo('act_other'));
    assert.deepEqual(result, { ok: true });
    assert.equal(t.heldChange, null);
    assert.equal(ctx.draftWrap.def.screens[0].sections[0].children[0].props.events.approve, 'act_other');
});
