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
    act_local: { kind: 'sequence', resultShape: { type: 'boolean' }, steps: [{ kind: 'toast', message: 'ok' }] },
    act_mail: { kind: 'sequence', resultShape: { type: 'boolean' }, steps: [{ kind: 'send_email', to: 'desk@example.test', subject: 'x', body: 'y' }] },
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

const { applyToolCall } = require('../../../appStudio/builderTools');
const { heldCardWords } = require('./heldCard.mts');
const NODE = 'cmp_a0000001';
const mapped = def => def.screens[0].sections[0].children[0].props.events ?? {};
const stock = () => {
    const def = timelineApp([{ id: NODE }], { actions: {
        ...ACTIONS,
        act_suggest: { kind: 'sequence', resultShape: { type: 'string' }, steps: [
            { kind: 'ai_generate', prompt: 'Suggest a quantity', output: 'text', resultVar: 'answer' },
            { kind: 'return', value: { kind: 'formula', expr: 'vars.answer.text' } },
        ] },
    } });
    def.codeComponents.OrderTimeline.events = { receive: {}, suggest: { returns: true } };
    return def;
};

test('a custom event binds by its declared name, including in a batch, and can be cleared independently', async () => {
    const wrap = { def: stock() };
    const call = (event, arg) => applyToolCall('app_bind_action', { nodeId: NODE, event, ...arg }, wrap);
    assert.ok((await call('onClick', { actionId: 'act_local' })).error);
    assert.ok((await call('receive', { actionId: 'act_unknown' })).error);
    assert.ok((await call('receive', { actionIds: ['act_local'] })).error);
    assert.ok((await call('toString', { actionId: 'act_local' })).error);
    assert.deepEqual(mapped(wrap.def), {});
    const bindings = [{ nodeId: NODE, event: 'receive', actionId: 'act_local' }, { nodeId: NODE, event: 'suggest', actionId: 'act_suggest' }];
    const result = await applyToolCall('app_bind_action', { bindings }, wrap);
    assert.equal(result.error, undefined);
    assert.deepEqual(mapped(wrap.def), { receive: 'act_local', suggest: 'act_suggest' });
    await call('suggest', { actionId: null });
    assert.deepEqual(mapped(wrap.def), { receive: 'act_local' });
});

test('one local event is usable while a separate AI event awaits owner permission in Dutch', async () => {
    const nl = require('../../../i18n/defaults/nl/studio_builder_lines.json').translations;
    const sent = [];
    const t = turn();
    const draftWrap = { def: stock(), _cardWords: await heldCardWords('nl', () => async (_locale, key) => nl[key]) };
    const ctx = { draftWrap, send: (_e, d) => sent.push(d) };
    const args = { id: NODE, props: { events: { receive: 'act_local', suggest: 'act_suggest' } } };
    const result = await runBuilderCall('app_update_component', args, t, ctx, applyToolCall);
    assert.equal(result.pendingConfirmation, true, JSON.stringify(result));
    assert.deepEqual(mapped(draftWrap.def), { receive: 'act_local' });
    assert.equal(t.heldChange.name, 'app_bind_action');
    assert.deepEqual(t.heldChange.args, { nodeId: NODE, event: 'suggest', actionId: 'act_suggest' });
    const [card] = sent[0].questions;
    assert.match(card.prompt, /apart gekoppeld/);
    assert.match(card.prompt, /suggest.*AI-provider/);
    assert.doesNotMatch(card.prompt, /act_suggest|ai_generate/);
    const answer = text => readConfirmation(t.heldChange, `Q: ${card.prompt}\nA: ${text}`);
    assert.equal(answer(card.options[1]).confirmed, false);
    assert.deepEqual(mapped(draftWrap.def), { receive: 'act_local' });
    const approval = answer(card.options[0]);
    assert.equal(approval.confirmed, true);
    await applyToolCall(approval.held.name, approval.held.args, draftWrap);
    assert.deepEqual(mapped(draftWrap.def), args.props.events);
});

test('the builder must repair a missing result contract before asking to connect AI', async () => {
    const draftWrap = { def: stock() };
    delete draftWrap.def.actions.act_suggest.resultShape;
    const t = turn();
    const ctx = { draftWrap, send: () => assert.fail('an invalid action cannot be offered for confirmation') };
    const result = await runBuilderCall('app_bind_action', { nodeId: NODE, event: 'suggest', actionId: 'act_suggest' }, t, ctx, applyToolCall);
    assert.match(result.error, /resultShape/);
    assert.deepEqual(mapped(draftWrap.def), {});
    assert.equal(t.heldChange, null);
});

test('an earlier approval does not grant a changed outbound action on a later draft', async () => {
    const { settleHeldChange } = require('./heldChanges.mts');
    const t = turn();
    const draftWrap = { def: stock() };
    const args = { nodeId: NODE, event: 'suggest', actionId: 'act_suggest' };
    await runBuilderCall('app_bind_action', args, t, { draftWrap, send() {} }, applyToolCall);
    const prior = t.heldChange;
    assert.ok(prior.widens);
    draftWrap.def.actions.act_suggest = ACTIONS.act_mail;
    const message = `Q: ${prior.prompt}\nA: ${APPLY}`;
    const outcome = await settleHeldChange({ prior, message, workMode: 'build', draftWrap, send() {}, sendError() {}, turn: turn() });
    assert.match(outcome, /access requested by this event changed/);
    assert.deepEqual(mapped(draftWrap.def), {});
});
