'use strict';

/**
 * The guards of the shared image service: only models the organisation allows
 * reach a provider, the limit is reserved before generating, several images
 * come from one call, and a Google image is recorded at its price.
 *
 * Run: cd server && node --test core/media/imageGeneration.guards.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateImage, generateImages, ImageGenerationError, seams } = require('./imageGeneration.mts');

const realSeams = { ...seams };
test.afterEach(() => { Object.assign(seams, realSeams); });

const WHO = { user_id: 'u1', organization_id: 'org-1', agent_id: null, agent_name: 'direct-chat', conversation_id: 'c1' };
const FAST = { key: 'fast', id: 'gemini-3.1-flash-image-preview', provider: 'google', label: 'Fast', hint: '' };
const QUALITY = { key: 'quality', id: 'gemini-3-pro-image-preview', provider: 'google', label: 'Quality', hint: '' };

function stub({ allowed = [FAST, QUALITY], granted = null, reached = null, remaining = null, failGoogle = false } = {}) {
    const seen = { resolved: [], google: [], usage: [], reserved: [], released: 0 };
    seams.allowedModels = () => ({ allowedImageModels: async () => allowed });
    seams.imageModels = () => ({
        IMAGE_PRICE_CURRENCY: 'EUR',
        resolveImageBackend: async (id) => { seen.resolved.push(id); return { provider: 'google', model: id, apiKey: 'g' }; },
    });
    seams.imageQuota = () => ({
        reserveImages: async (userId, n) => {
            seen.reserved.push(n);
            if (reached) return { reached };
            return { reservation: { granted: granted ?? n, remaining, release() { seen.released++; } } };
        },
    });
    seams.providers = () => ({
        googleAdapter: {
            generateImage: async (apiKey, prompt, options) => {
                seen.google.push(options);
                if (failGoogle) return { imageBase64: null };
                return { imageBase64: 'R08=', mimeType: 'image/png', text: null };
            },
        },
    });
    seams.usageStore = () => ({ logUsage: async (row) => { seen.usage.push(row); } });
    return seen;
}

test('an unknown model key falls back to the organisation default, never to the provider as given', async () => {
    const seen = stub();
    await generateImage({ prompt: 'a bee', model: 'some-old-model', who: WHO });
    assert.deepEqual(seen.resolved, ['gemini-3.1-flash-image-preview']);
});

test('a short key picks its model', async () => {
    const seen = stub();
    await generateImage({ prompt: 'a bee', model: 'quality', who: WHO });
    assert.deepEqual(seen.resolved, ['gemini-3-pro-image-preview']);
});

test('a model the organisation does not allow is not used', async () => {
    const seen = stub({ allowed: [FAST] });
    await generateImage({ prompt: 'a bee', model: 'gemini-3-pro-image-preview', who: WHO });
    assert.deepEqual(seen.resolved, ['gemini-3.1-flash-image-preview']);
});

test('no allowed model is "not configured"', async () => {
    stub({ allowed: [] });
    await assert.rejects(generateImage({ prompt: 'a bee', who: WHO }), (e) => e instanceof ImageGenerationError && e.code === 'not_configured');
});

test('a shape outside the list becomes square', async () => {
    const seen = stub();
    await generateImage({ prompt: 'a bee', aspectRatio: 'landscape', who: WHO });
    assert.equal(seen.google[0].aspectRatio, '1:1');
});

test('count makes several images in one call, cut to what the limit leaves, and releases the reservation', async () => {
    const seen = stub({ granted: 2, remaining: { window: 'day', limit: 5, left: 0 } });
    const out = await generateImages({ prompt: 'a bee', count: 4, who: WHO });
    assert.deepEqual(seen.reserved, [4]);
    assert.equal(out.images.length, 2);
    assert.equal(seen.usage.length, 2);
    assert.deepEqual(out.remaining, { window: 'day', limit: 5, left: 0 });
    assert.equal(seen.released, 1);
});

test('a used-up limit is limit_reached with the window and the time it frees up', async () => {
    const reached = { window: 'day', limit: 5, used: 5, message: 'You have reached your image limit (5 per 24 hours).', resetAt: '2026-11-28T08:00:00.000Z' };
    const seen = stub({ reached });
    await assert.rejects(generateImages({ prompt: 'a bee', who: WHO }), (e) => e.code === 'limit_reached' && e.status === 429 && e.reached.resetAt === reached.resetAt);
    assert.equal(seen.google.length, 0);
});

test('a failed generation releases the reservation', async () => {
    const seen = stub({ failGoogle: true });
    await assert.rejects(generateImage({ prompt: 'a bee', who: WHO }), (e) => e.code === 'no_image');
    assert.equal(seen.released, 1);
});

test('a Google image is recorded at the price of one image', async () => {
    const seen = stub();
    await generateImage({ prompt: 'a bee', model: 'quality', who: WHO });
    assert.equal(seen.usage[0].model, 'gemini-3-pro-image-preview');
    assert.equal(seen.usage[0].provider_type, 'google');
    assert.equal(seen.usage[0].unit_cost.currency, 'USD');
    assert.ok(seen.usage[0].unit_cost.amount > 0);
});
