// @typecheck strict
/**
 * Gemini prompt caching: the adapter relies on Gemini's implicit (automatic)
 * prefix cache and creates no explicit context caches.
 *
 * The explicit cache used to be keyed on the full systemInstruction, which
 * includes the per-turn block (the clock to the minute, memories, KB chunks),
 * so nearly every turn created a new cache: an extra API call before the first
 * token, an hour of storage nobody recorded as cost, and a failing call on
 * Gemini 4, which has no explicit caches. Its key also left out the API key, so
 * a second provider config was handed a cache name of another project.
 *
 * Run: node --test core/providers/google.cacheToolChoice.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');

const GoogleProvider = require('./google');

const SYSTEM = 'You are a careful assistant. '.repeat(400); // well past any cache floor
const TOOLS = [{ type: 'function', function: { name: 'answer', description: 'Give the answer', parameters: { type: 'object', properties: { value: { type: 'string' } } } } }];
const MSGS = [{ role: 'system', content: SYSTEM }, { role: 'user', content: 'hi' }];

function stubbed() {
    /** @type {any[]} */
    const created = [];
    /** @type {any[]} */
    const requests = [];
    const p = new GoogleProvider();
    p.createClient = () => /** @type {any} */ ({
        caches: { create: async (/** @type {any} */ cfg) => { created.push(cfg); return { name: `cachedContents/${created.length}` }; } },
        models: { generateContent: async (/** @type {any} */ params) => { requests.push(params); return { candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: {} }; } },
    });
    return { p, created, requests };
}

test('a long system prompt creates no explicit cache; system, tools and tool choice go inline', async () => {
    const { p, created, requests } = stubbed();
    await p.chat('k', null, 'gemini-3-flash-preview', MSGS, { tools: TOOLS, toolChoice: 'required' });

    assert.strictEqual(created.length, 0);
    assert.strictEqual(requests[0].config.cachedContent, undefined);
    assert.strictEqual(requests[0].config.systemInstruction, SYSTEM);
    assert.deepStrictEqual(requests[0].config.toolConfig, { functionCallingConfig: { mode: 'ANY' } });
    assert.strictEqual(requests[0].config.tools.length, 1);
});

test('two API keys with the same prompt never share anything server-side', async () => {
    const { p, created, requests } = stubbed();
    await p.chat('org-a-key', null, 'gemini-2.5-flash', MSGS, {});
    await p.chat('org-b-key', null, 'gemini-2.5-flash', MSGS, {});
    assert.strictEqual(created.length, 0);
    assert.deepStrictEqual(requests.map((r) => r.config.cachedContent), [undefined, undefined]);
});

test('the per-turn system block rides on the last user turn, so systemInstruction is byte-stable', async () => {
    const { p, requests } = stubbed();
    const turn = (/** @type {string} */ now, /** @type {string} */ q) => [
        { role: 'system', content: 'STABLE' },
        { role: 'user', content: 'earlier' },
        { role: 'assistant', content: 'ok' },
        { role: 'system', content: `Now: ${now}` },
        { role: 'user', content: q },
    ];
    await p.chat('k', null, 'gemini-3-flash-preview', turn('10:01', 'first'), {});
    await p.chat('k', null, 'gemini-3-flash-preview', turn('10:02', 'second'), {});

    assert.strictEqual(requests[0].config.systemInstruction, 'STABLE');
    assert.strictEqual(requests[1].config.systemInstruction, 'STABLE');
    // The history before the current turn is identical between the two requests.
    assert.deepStrictEqual(requests[0].contents.slice(0, 2), requests[1].contents.slice(0, 2));
    const last = requests[1].contents.at(-1);
    assert.strictEqual(last.role, 'user');
    assert.ok(last.parts[0].text.includes('Now: 10:02'));
    assert.strictEqual(last.parts.at(-1).text, 'second', "the user's own words come last");
});
