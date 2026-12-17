const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { delivery } = require('./turnDelivery.mts');
const { reader } = require('../../../core/conversation/turnReplay.mts');

const owner = { id: 'alice', organizationId: 'org' };
async function setup(t, enabled = true) {
    t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 100000 });
    const response = new EventEmitter();
    const sent = [];
    const cancel = t.mock.fn();
    const transport = await delivery(owner, response, (event, data) => sent.push({ event, data }), enabled, cancel);
    t.after(() => transport.finish());
    return { response, sent, cancel, transport };
}

test('closing a socket leaves time to resume but does not run an abandoned turn forever', async t => {
    const { response, sent, cancel, transport } = await setup(t);
    const { token } = sent[0].data;
    response.emit('close');
    transport.send('content', { text: 'answer' });
    assert.equal(cancel.mock.callCount(), 0);
    t.mock.timers.tick(30001);
    assert.equal(cancel.mock.callCount(), 1);
    assert.equal(await reader({ ...owner, id: 'bob' }, token, null).exists(), false);
    assert.equal(await reader({ ...owner, organizationId: 'other' }, token, null).exists(), false);
});

test('Stop while disconnected cancels the original turn without waiting for expiry', async t => {
    const { response, sent, cancel } = await setup(t);
    response.emit('close');
    await reader(owner, sent[0].data.token, null).stop();
    t.mock.timers.tick(500);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancel.mock.callCount(), 1);
});

test('clients without replay retain immediate cancellation and the original wire format', async t => {
    const { response, sent, cancel, transport } = await setup(t, false);
    transport.send('content', { text: 'hello' });
    response.emit('close');
    assert.equal(cancel.mock.callCount(), 1);
    assert.deepEqual(sent, [{ event: 'content', data: { text: 'hello' } }]);
});
