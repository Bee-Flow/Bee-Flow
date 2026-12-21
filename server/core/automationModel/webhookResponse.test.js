'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webhookReply, responseTargets } = require('./webhookResponse.mts');
const { validateDefinition } = require('../../automation/validate');

const trigger = { id: 't', kind: 'webhook', type: 'trigger' };
const response = { id: 'ack', type: 'webhook_response', replyStatus: 200, replyCode: 'verified' };

test('only a short literal code and a supported status cross the boundary', () => {
    for (const replyStatus of [200, 201, 202, 400, 409, 422]) {
        assert.deepEqual(webhookReply({ ...response, replyStatus, replyBody: 'private', headers: { cookie: 1 } }), {
            status: replyStatus, body: { code: 'verified' },
        });
    }
    assert.deepEqual(webhookReply({ replyStatus: 204 }), { status: 204, body: {} });
    for (const replyStatus of [301, 302, 307, 401, 403, 429, 500, '200', 200.1]) {
        assert.equal(webhookReply({ ...response, replyStatus }), null);
    }
    for (const replyCode of ['{{trigger.output}}', '<html>', '', 'a\nb', 'x'.repeat(65), null, { kind: 'ref', path: 'trigger.output' }]) {
        assert.equal(webhookReply({ ...response, replyCode }), null);
    }
});

test('responses belong to their own webhook root and cannot follow an earlier reply', () => {
    const second = { ...trigger, id: 'second' };
    const graph = {
        trigger, triggers: [second], steps: [response, { ...response, id: 'late' }],
        edges: [{ from: 'second', to: 'ack' }, { from: 'ack', to: 'late' }],
    };
    assert.deepEqual([...responseTargets(graph, 't')], []);
    assert.deepEqual([...responseTargets(graph, 'second')], ['ack']);
    const { errors } = validateDefinition(graph);
    assert.ok(errors.some(e => e.code === 'webhook_response.trigger'), JSON.stringify(errors));
    graph.steps[0] = { ...response, disabled: true };
    assert.deepEqual([...responseTargets(graph, 'second')], ['late']);
});

test('the builder requires a reachable webhook, an explicit status and a safe code', () => {
    const codes = (step, kind = 'webhook') => validateDefinition({
        trigger: { ...trigger, kind }, steps: [step], edges: [{ from: 't', to: 'ack' }],
    }).errors.map(e => e.code);
    assert.deepEqual(codes(response), []);
    assert.ok(codes(response, 'manual').includes('webhook_response.trigger'));
    assert.ok(codes({ ...response, replyCode: 'private value' }).includes('webhook_response.config'));
    assert.ok(codes({ ...response, forEach: { overRef: 'trigger.output.rows' } }).includes('webhook_response.scope'));
});
