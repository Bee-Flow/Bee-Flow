// @typecheck
/**
 * Fine-grained tool streaming on Claude: a tool whose arguments carry a long
 * body (a document's `content`, a page's `bodyHtml`, `code`) is declared with
 * `eager_input_streaming: true`, so its input streams as it is generated
 * instead of in late, buffered chunks, and the chat can show it being written.
 * Other tools keep the buffered default.
 * https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming
 *
 * Run: node --test core/providers/claude.eagerInputStreaming.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const ClaudeProvider = require('./claude');

const provider = new ClaudeProvider();

test('a tool with a long-body string field streams its input eagerly', () => {
    const [doc] = provider.normalizeTools([{ type: 'function', function: {
        name: 'create_word_document', description: 'd',
        parameters: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' } } },
    } }]);
    assert.equal(doc.eager_input_streaming, true);
    assert.equal(doc.name, 'create_word_document');
});

test('a tool with only short arguments keeps the buffered default (no field at all)', () => {
    const [search] = provider.normalizeTools([{ type: 'function', function: {
        name: 'web_search', description: 's', parameters: { type: 'object', properties: { query: { type: 'string' } } },
    } }]);
    assert.equal('eager_input_streaming' in search, false);
});

test('a long-body name that is not a string (an object, an array) does not count', () => {
    const [t] = provider.normalizeTools([{ name: 'set_meta', input_schema: { type: 'object', properties: { content: { type: 'object' } } } }]);
    assert.equal('eager_input_streaming' in t, false);
});
