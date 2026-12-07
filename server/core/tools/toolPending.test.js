const test = require('node:test');
const assert = require('node:assert/strict');
const { createPendingAnnouncer } = require('./toolPending.mts');

function harness(offered = ['create_word_document', 'office_edit']) {
    const sent = [];
    const announcer = createPendingAnnouncer((event, data) => sent.push([event, data]), (name) => offered.includes(name));
    return { sent, announcer };
}

test('a call is announced once, by name only, on the first piece of its arguments', () => {
    const { sent, announcer } = harness();
    announcer.onArgsDelta('create_word_document', '{"ti');
    announcer.onArgsDelta('create_word_document', '{"title":"Secret plan"');
    announcer.onArgsDelta('create_word_document', '{"title":"Secret plan","body":"..."}');
    assert.deepEqual(sent, [['tool_pending', { name: 'create_word_document' }]]);
});

test('a name the model was not offered is never announced', () => {
    const { sent, announcer } = harness();
    announcer.onArgsDelta('delete_everything', '{"a":1');
    assert.deepEqual(sent, []);
});

test('a second call of the same tool is a new announcement: after the first is whole, or when the arguments start again', () => {
    const { sent, announcer } = harness();
    announcer.onArgsDelta('office_edit', '{"file":"a.xlsx","operations":[');
    announcer.callEnded();
    announcer.onArgsDelta('office_edit', '{"file":"a.xlsx","operations":[{"op":');
    announcer.onArgsDelta('office_edit', '{"f');
    assert.equal(sent.length, 3);
    assert.ok(sent.every(([event, data]) => event === 'tool_pending' && data.name === 'office_edit'));
});

test('another tool name is a new call', () => {
    const { sent, announcer } = harness();
    announcer.onArgsDelta('office_edit', '{"file":"a.xlsx"');
    announcer.onArgsDelta('create_word_document', '{"title":"long enough to be longer than the last"');
    assert.deepEqual(sent.map(([, d]) => d.name), ['office_edit', 'create_word_document']);
});

test('an unusable call takes its row back, and only when it was announced', () => {
    const { sent, announcer } = harness();
    announcer.callInvalid('office_edit');
    announcer.onArgsDelta('office_edit', '{"file":');
    announcer.callInvalid('office_edit');
    assert.deepEqual(sent, [['tool_pending', { name: 'office_edit' }], ['tool_pending_clear', { name: 'office_edit' }]]);
});

test('a delta without a name says nothing', () => {
    const { sent, announcer } = harness();
    announcer.onArgsDelta(undefined, '{"a":1');
    announcer.onArgsDelta('', '{"a":1');
    assert.deepEqual(sent, []);
});
