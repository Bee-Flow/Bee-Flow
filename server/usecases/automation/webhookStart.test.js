'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { responseWindow } = require('./webhookStart');
const { execWebhookResponse } = require('../../core/automationRunner/webhookResponse.mts');

const step = { id: 'reply', type: 'webhook_response', replyStatus: 200, replyCode: 'ok' };
const windowFor = ms => responseWindow(new Set(['reply', 'other']), ms);

test('the first selected branch alone can reply, only after the parent run is committed', async () => {
    const channel = windowFor();
    const ctx = { onWebhookResponse: channel.send };
    const run = (id = step.id, mode = 'live') => execWebhookResponse({ ...step, id }, ctx, mode).output;
    assert.equal(run().sent, false);
    channel.open();
    assert.equal(run('absent').sent, false);
    assert.equal(run('reply', 'dry_run').sent, false);
    assert.equal(run().sent, true);
    assert.equal(run('other').sent, false);
    assert.deepEqual(await channel.response, { status: 200, body: { code: 'ok' } });
    assert.equal(channel.close(), false);
});

test('a late response, a pause and an ordinary manual run leave the default acknowledgement alone', async () => {
    const slow = windowFor(5);
    slow.open();
    assert.equal(await slow.response, null);
    assert.equal(execWebhookResponse(step, { onWebhookResponse: slow.send }, 'live').output.sent, false);
    const paused = windowFor();
    paused.open();
    paused.close();
    assert.equal(await paused.response, null);
    assert.equal(execWebhookResponse(step, {}, 'live').output.sent, false);
    assert.throws(() => execWebhookResponse({ ...step, replyCode: '{{private}}' }, {}, 'live'), /public code/);
    assert.throws(() => execWebhookResponse(step, { layerStack: ['layer'] }, 'live'), /main flow/);
});
