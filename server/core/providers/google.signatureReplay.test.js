// @typecheck strict
/**
 * Tool signatures on Gemini are opaque, model-issued values. Exercise the
 * native SDK boundary and a streamed parallel-tool round trip without a live
 * model, including the rule that thought text stays out of stored history.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const GoogleProvider = require('./google');
const GoogleVertexProvider = require('./googleVertex');

const PRIVATE_THOUGHT = 'PRIVATE THOUGHT MUST NOT REPLAY';

/** @param {any} response @param {any[]} requests @returns {any} */
function client(response, requests) {
    return {
        models: {
            generateContent: async (/** @type {any} */ params) => {
                requests.push(params);
                return response;
            },
            generateContentStream: async (/** @type {any} */ params) => {
                requests.push(params);
                return (async function* stream() { for (const chunk of response) yield chunk; })();
            },
        },
    };
}

const signedParallelParts = [
    { thought: true, text: PRIVATE_THOUGHT, thoughtSignature: 'sig-first' },
    { functionCall: { name: 'read_a', args: { path: 'a' } } },
    { functionCall: { name: 'read_b', args: { path: 'b' } }, thoughtSignature: 'sig-second' },
];

for (const Provider of [GoogleProvider, GoogleVertexProvider]) {
    test(Provider.name + ' streams parallel calls and keeps cache reads on later chunks', async () => {
        /** @type {any[]} */
        const requests = [];
        const provider = new Provider();
        const chunks = [
            {
                candidates: [{ content: { parts: signedParallelParts } }],
                usageMetadata: { promptTokenCount: 4096, cachedContentTokenCount: 1200 },
            },
            { usageMetadata: { promptTokenCount: 4096, candidatesTokenCount: 0 } },
        ];
        provider.createClient = () => /** @type {any} */ (client(chunks, requests));
        /** @type {{ type: string, data: any }[]} */
        const events = [];
        await provider.stream('key', null, 'gemini-3.1-pro-preview', [{ role: 'user', content: 'read both' }], {}, (/** @type {string} */ type, /** @type {any} */ data) => events.push({ type, data }));

        const calls = events.filter((event) => event.type === 'tool_use').map((event) => event.data);
        assert.deepEqual(calls.map((call) => call.thought_signature), ['sig-first', 'sig-second']);
        const done = events.find((event) => event.type === 'done');
        assert.ok(done);
        assert.equal(done.data.cached_tokens, 1200);
        assert.equal(JSON.stringify(calls).includes(PRIVATE_THOUGHT), false);

        const history = [
            { role: 'user', content: 'read both' },
            { role: 'assistant', content: null, tool_calls: calls.map((call) => ({
                id: call.id,
                function: { name: call.name, arguments: JSON.stringify(call.input) },
                _thought_signature: call.thought_signature,
            })) },
            { role: 'tool', tool_call_id: calls[0].id, content: '{"ok":true}' },
            { role: 'tool', tool_call_id: calls[1].id, content: '{"ok":true}' },
        ];
        provider.createClient = () => /** @type {any} */ (client([{ candidates: [{ content: { parts: [{ text: 'done' }] } }] }], requests));
        await provider.stream('key', null, 'gemini-3.1-pro-preview', history, {}, () => {});
        const model = requests[1].contents.find((/** @type {any} */ turn) => turn.role === 'model');
        assert.deepEqual(model.parts.map((/** @type {any} */ part) => part.thoughtSignature), ['sig-first', 'sig-second']);
        assert.equal(JSON.stringify(requests[1]).includes(PRIVATE_THOUGHT), false);
    });

}

test('a provider error after receiving a complete tool call does not release it', async () => {
    const provider = new GoogleProvider();
    provider.createClient = () => /** @type {any} */ ({
        models: {
            generateContentStream: async () => (async function* stream() {
                yield { candidates: [{ content: { parts: [{ functionCall: { name: 'write', args: { path: 'a' } }, thoughtSignature: 'sig-write' }] } }] };
                throw new Error('connection lost after the call chunk');
            })(),
        },
    });
    /** @type {string[]} */
    const events = [];
    await provider.stream('key', null, 'gemini-3.1-pro-preview', [{ role: 'user', content: 'write' }], {}, (/** @type {string} */ type) => events.push(type));
    assert.ok(events.includes('error'));
    assert.equal(events.includes('tool_use'), false);
    assert.equal(events.at(-1), 'done');
});

test('a cancelled stream after receiving a complete tool call does not release it', async () => {
    const provider = new GoogleProvider();
    const controller = new AbortController();
    provider.createClient = () => /** @type {any} */ ({
        models: {
            generateContentStream: async () => (async function* stream() {
                yield { candidates: [{ content: { parts: [{ functionCall: { name: 'write', args: { path: 'a' } }, thoughtSignature: 'sig-write' }] } }] };
                controller.abort();
            })(),
        },
    });
    /** @type {string[]} */
    const events = [];
    await provider.stream('key', null, 'gemini-3.1-pro-preview', [{ role: 'user', content: 'write' }], { signal: controller.signal }, (/** @type {string} */ type) => events.push(type));
    assert.equal(events.includes('tool_use'), false);
    assert.equal(events.includes('error'), false);
    assert.equal(events.at(-1), 'done');
});
