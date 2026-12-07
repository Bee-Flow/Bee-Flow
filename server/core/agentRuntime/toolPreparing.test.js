// @typecheck
/**
 * The live "tool is being written" signal (./toolPreparing.mts): while a model
 * generates a tool call's arguments, the chat gets `tool_preparing` with the
 * tool name, the field being written and a character count, throttled, and
 * never the argument text itself (the Privacy Shield has not seen it yet).
 *
 * Run: node --test core/agentRuntime/toolPreparing.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createToolPreparingReporter, contentFieldOf } = require('./toolPreparing.mts');

function harness() {
    /** @type {{ event: string, data: any }[]} */
    const sent = [];
    let now = 0;
    const report = createToolPreparingReporter((event, data) => sent.push({ event, data }), { now: () => now, intervalMs: 250 });
    return { sent, report, tick: (/** @type {number} */ ms) => { now += ms; } };
}

test('the first delta of a call is sent at once, with the name and a count, never the text', () => {
    const h = harness();
    h.report('document_write', '{"title":"Budget for Jan Jansen","content":"Dear');
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].event, 'tool_preparing');
    assert.deepEqual(Object.keys(h.sent[0].data).sort(), ['chars', 'field', 'name']);
    assert.equal(h.sent[0].data.name, 'document_write');
    assert.equal(h.sent[0].data.field, 'content');
    assert.equal(h.sent[0].data.chars, '{"title":"Budget for Jan Jansen","content":"Dear'.length);
    assert.ok(!JSON.stringify(h.sent).includes('Jansen'), 'no argument text leaves the server');
});

test('later deltas are throttled to one per interval', () => {
    const h = harness();
    h.report('webpage_file_write', '{"path":"index.html","content":"<');
    for (let i = 0; i < 20; i++) { h.tick(10); h.report('webpage_file_write', `{"path":"index.html","content":"<${'x'.repeat(i)}`); }
    assert.equal(h.sent.length, 1, '200 ms of deltas: still the first one only');
    h.tick(60);
    h.report('webpage_file_write', '{"path":"index.html","content":"<html>');
    assert.equal(h.sent.length, 2);
});

test('a new call (another name, or arguments that start over) is sent at once', () => {
    const h = harness();
    h.report('read_url', '{"url":"https://exa');
    h.tick(5);
    h.report('web_search', '{"q');
    assert.equal(h.sent.length, 2, 'another tool');
    h.tick(5);
    h.report('web_search', '{');
    assert.equal(h.sent.length, 3, 'the same tool, a second call: its arguments start over');
});

test('the delta where a content field starts goes out at once, so the label can change', () => {
    const h = harness();
    h.report('create_word_document', '{"title":"Q');
    h.tick(10);
    h.report('create_word_document', '{"title":"Q4","content":"');
    assert.equal(h.sent.length, 2);
    assert.equal(h.sent[0].data.field, undefined);
    assert.equal(h.sent[1].data.field, 'content');
});

test('a delta without a name or a string is ignored', () => {
    const h = harness();
    h.report('', '{"a":1');
    h.report('x', /** @type {any} */ (undefined));
    assert.equal(h.sent.length, 0);
});

test('contentFieldOf names the last known content field the arguments reached', () => {
    assert.equal(contentFieldOf('{"path":"a.css","css":"body{'), 'css');
    assert.equal(contentFieldOf('{"title":"x","bodyHtml":"<p>'), 'bodyHtml');
    assert.equal(contentFieldOf('{"language":"python","code":"print('), 'code');
    assert.equal(contentFieldOf('{"query":"weather"'), undefined);
    assert.equal(contentFieldOf('{"content":"the word \\"code\\" in text'), 'content', 'a quoted word inside the value is not a key');
});
