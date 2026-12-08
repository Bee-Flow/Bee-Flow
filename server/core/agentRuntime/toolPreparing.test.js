// @typecheck
/**
 * Which tools stream their input as it is written (./toolPreparing.mts): those that take a long body.
 *
 * Run: node --test core/agentRuntime/toolPreparing.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { takesLongBody, eagerInputStreamingFor } = require('./toolPreparing.mts');

test('a tool with a top-level string body field takes a long body', () => {
    assert.equal(takesLongBody({ properties: { title: { type: 'string' }, content: { type: 'string' } } }), true);
    assert.equal(takesLongBody({ properties: { code: { type: ['string', 'null'] } } }), true);
});

test('a tool without one, or a body that is not a string, does not', () => {
    assert.equal(takesLongBody({ properties: { query: { type: 'string' } } }), false);
    assert.equal(takesLongBody({ properties: { content: { type: 'array' } } }), false);
    assert.equal(takesLongBody(null), false);
});

test('only a long-body tool asks Claude to stream its input eagerly', () => {
    assert.deepEqual(eagerInputStreamingFor({ properties: { bodyHtml: { type: 'string' } } }), { eager_input_streaming: true });
    assert.deepEqual(eagerInputStreamingFor({ properties: { query: { type: 'string' } } }), {});
});
