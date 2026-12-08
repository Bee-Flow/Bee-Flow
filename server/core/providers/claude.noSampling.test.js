// @typecheck strict
/**
 * No sampling parameters on any Claude request.
 *
 * @anthropic-ai/sdk 1.x sends `anthropic-version: 2026-10-21`, and on that
 * version a Messages request carrying `temperature`, `top_p` or `top_k`
 * returns a 400 on EVERY model, even at the default value. The legacy models
 * that used to accept them (Opus 4.6, Sonnet 4.6, Haiku 4.5, Claude 3.x) are
 * no exception, and neither is the old "temperature must be 1 with thinking"
 * rule of the budget_tokens path.
 *
 * Run: cd server && node --test core/providers/claude.noSampling.test.js
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const ClaudeProvider = require('./claude');

const p = new ClaudeProvider();
const MSGS = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }];

const MODELS = [
    'claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'claude-3-5-sonnet-20241022',
    'claude-opus-5', 'claude-sonnet-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-2',
];

const OPTION_SETS = [
    { temperature: 0.7 },
    { temperature: 0, reasoningEffort: 'none' },
    { temperature: 0.3, reasoningEffort: 'high' },
    { temperature: 1, budgetTokens: 4096 },
    { temperature: 0.2, toolChoice: { name: 't' }, tools: [{ name: 't', input_schema: { type: 'object' } }] },
];

test('no Claude request carries temperature, top_p or top_k (2026-10-21 rejects them)', () => {
    for (const model of MODELS) {
        for (const opts of OPTION_SETS) {
            const params = /** @type {Record<string, unknown>} */ (p._buildSdkParams(model, MSGS, { ...opts }));
            for (const key of ['temperature', 'top_p', 'top_k']) {
                assert.equal(params[key], undefined, `${model} ${JSON.stringify(opts)} sent ${key}`);
            }
        }
    }
});

test('the SDK this adapter uses really sends 2026-10-21', async () => {
    /** @type {Record<string, string>} */
    const seen = {};
    const client = /** @type {any} */ (p.createClient('test-key'));
    // A fake fetch on the client: no network, only the headers the SDK builds.
    client.fetch = async (/** @type {string} */ _url, /** @type {{ headers: HeadersInit }} */ init) => {
        new Headers(init.headers).forEach((v, k) => { seen[k] = v; });
        return new Response('{"data":[],"has_more":false}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    await client.models.list();
    assert.equal(seen['anthropic-version'], '2026-10-21',
        'the SDK changed its API version: re-check which sampling params it allows');
});
