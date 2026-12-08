// @typecheck strict
/**
 * DB-free tests — pricingService.listKnownPricing, the donor list for the estimate of an
 * unknown model. Without a fetched community file only the repo snapshots are there.
 *
 * Run: cd server && node --test core/llm/pricingService.known.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { listKnownPricing, getModelPricingDetail } = require('./pricingService');

test('lists the repo snapshots, each tagged with the provider that sells it', () => {
    const list = listKnownPricing();
    assert.ok(list.length > 0);
    const openai = list.filter((e) => e.vendor === 'openai');
    const claude = list.filter((e) => e.vendor === 'claude');
    assert.ok(openai.length > 0 && claude.length > 0);
    for (const e of list) {
        assert.strictEqual(typeof e.id, 'string');
        assert.ok(Number.isFinite(e.input) && Number.isFinite(e.output), e.id);
        assert.strictEqual(e.currency, 'USD');
        assert.strictEqual(e.source, 'repo');
    }
    assert.strictEqual(new Set(list.map((e) => e.id)).size, list.length, 'one entry per id');
});

test('a repo snapshot keeps its long-context tier (Haiku 5.5 above 100K prompt tokens)', () => {
    const d = getModelPricingDetail('claude-haiku-5-5');
    assert.ok(d, 'Haiku 5.5 has a repo price');
    assert.strictEqual(d.source, 'repo');
    assert.deepStrictEqual(d.longCtx, { threshold: 100_000, input: 0.50, output: 2.50, cacheRead: 0.05 });
    assert.strictEqual(getModelPricingDetail('claude-opus-5-5')?.longCtx, null, 'no tier on a flat-priced model');
});
