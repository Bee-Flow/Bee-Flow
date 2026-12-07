// @typecheck
/**
 * Unit tests: the shared base of the hosted open-weight catalogs (Scaleway,
 * IONOS) — what both adapters do to every request body.
 *
 * Run: node --test core/providers/catalogProvider.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const ScalewayProvider = require('./scaleway');
const IonosProvider = require('./ionos');
const { LATE_SYSTEM_FRAME } = require('./lateSystemFold.mts');

/** @type {Array<{ label: string, adapter: import('./catalogProvider'), model: string }>} */
const ADAPTERS = [
    { label: 'scaleway', adapter: new ScalewayProvider(), model: 'gemma-4-26b-a4b-it' },
    { label: 'ionos', adapter: new IonosProvider(), model: 'qwen3.8-27b' },
];

for (const { label, adapter, model } of ADAPTERS) {
    test(`${label}: a late system message (the per-turn block) rides the last user turn`, () => {
        // The shape prompt assembly sends once the volatile block sits behind
        // the history: strict templates (Gemma on vLLM) reject the second system
        // message, so it must reach the server folded into the user turn.
        const body = adapter.buildRequestBody(model, [
            { role: 'system', content: 'stable' },
            { role: 'user', content: 'u1' },
            { role: 'assistant', content: 'a1' },
            { role: 'system', content: 'clock and memories' },
            { role: 'user', content: 'u2' },
        ], { stream: true });
        const messages = /** @type {Array<{ role: string, content: string }>} */ (body.messages);
        assert.deepStrictEqual(messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
        assert.strictEqual(messages[0].content, 'stable', 'block 0 stays byte-identical');
        assert.strictEqual(messages[1].content, 'u1', 'the history is untouched, so it is a prefix-cache hit');
        assert.strictEqual(messages[3].content, `${LATE_SYSTEM_FRAME}\nclock and memories\n\nu2`);
    });

    test(`${label}: a list with one leading system message passes through as is`, () => {
        const messages = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
        const body = adapter.buildRequestBody(model, messages, {});
        assert.deepStrictEqual(body.messages, messages);
    });
}
