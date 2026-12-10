'use strict';

/**
 * The chat image tool on top of the shared image service: a refusal (image
 * limit, nothing configured, provider failure) comes back to the model as an
 * error it must pass on, and nothing is sent to the client. A generated image
 * is stored and registered as an asset, except in an incognito chat.
 *
 * Run: cd server && node --test core/tools/imageGenTool.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { seams } = require('../media/imageGeneration.mts');
const storageStore = require('../../stores/storageStore');
const { executeImageGenTool, toolSeams } = require('./imageGenTool');

const realSeams = { ...seams };
test.afterEach(() => { Object.assign(seams, realSeams); });

/** What the image limit says next (null = may generate), and the calls Azure received. */
let limitReached = null;
const requests = [];

/** Azure with one priced deployment; the provider answers with a fixed image or throws `failure`. */
function useAzure(t, { failure = null } = {}) {
    seams.imageModels = () => ({
        IMAGE_PRICE_CURRENCY: 'EUR',
        resolveImageBackend: async (requested) => ({
            provider: 'azure', model: 'gpt-image-1.5', deployment: String(requested || '').replace('azure/', '') || 'img-prod',
            endpoint: 'https://res.openai.azure.com', apiKey: 'k', pricePerImage: 0.05,
        }),
    });
    seams.allowedModels = () => ({ allowedImageModels: async () => [{ key: 'gpt-image-1.5', id: 'azure/img-prod' }] });
    seams.imageQuota = () => ({
        reserveImages: async (userId, n) => (limitReached
            ? { reached: limitReached }
            : { reservation: { granted: n, remaining: { window: 'day', limit: 10, left: 10 - n }, release() {} } }),
    });
    seams.azureImages = () => ({
        generateAzureImage: async (input) => {
            requests.push(input);
            if (failure) throw failure;
            return { imageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFElEQVQImWP4f4bh/xkGEP5/hgEANj4HLWp2abcAAAAASUVORK5CYII=', mimeType: 'image/png', usage: null };
        },
    });
    const usage = [];
    seams.usageStore = () => ({ logUsage: async (row) => { usage.push(row); } });
    const uploads = [];
    const registered = [];
    t.mock.method(storageStore, 'isAvailable', () => true);
    t.mock.method(storageStore, 'buildKey', (userId, folder, name) => `users/${userId}/${folder}/${name}`);
    t.mock.method(storageStore, 'uploadFile', async (key) => { uploads.push(key); });
    t.mock.method(storageStore, 'uploadSealedFile', async (key) => { uploads.push(key); return { key }; });
    t.mock.method(storageStore, 'buildProxyUrl', (key) => `/api/storage/file/${key}`);
    t.mock.method(toolSeams, 'assets', () => ({
        register: async (a) => { registered.push(a); return { ref: 'asset:img_0123456789abcdef01234567' }; },
    }));
    return { usage, uploads, registered };
}

const REQ = { session: { user: { id: 'u1', organizationId: 'org-1' } } };

test('the image goes to the client once, is billed to the caller, stored and registered with its conversation', async (t) => {
    requests.length = 0;
    const { usage, registered } = useAzure(t);
    const sent = [];
    const result = await executeImageGenTool({ prompt: 'a bee', aspect_ratio: '16:9' }, (type, data) => sent.push({ type, data }), REQ, { userId: 'u1', orgId: 'org-1', conversationId: 'c1' });
    assert.strictEqual(result.success, true);
    assert.match(result.imageUrl, /^\/api\/storage\/file\/users\/u1\/images\/[a-f0-9]+--generated-image\.png$/);
    assert.strictEqual(result.ref, 'asset:img_0123456789abcdef01234567');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].type, 'image');
    assert.strictEqual(sent[0].data.ref, 'asset:img_0123456789abcdef01234567');
    assert.deepStrictEqual(sent[0].data.remaining, { window: 'day', limit: 10, left: 9 });
    assert.strictEqual(requests[0].deployment, 'img-prod');
    assert.strictEqual(requests[0].aspectRatio, '16:9');
    assert.strictEqual(usage.length, 1);
    assert.strictEqual(usage[0].conversation_id, 'c1');
    assert.deepStrictEqual(usage[0].unit_cost, { amount: 0.05, currency: 'EUR' });
    assert.strictEqual(registered[0].conversationId, 'c1');
    assert.strictEqual(registered[0].origin, 'generated');
});

test('the address the model reads carries the focal point; the stored and shown address stays plain', async (t) => {
    useAzure(t);
    const sharp = require('sharp');
    const subject = await sharp({ create: { width: 60, height: 60, channels: 3, background: { r: 255, g: 40, b: 0 } } }).png().toBuffer();
    const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: { r: 120, g: 120, b: 120 } } })
        .composite([{ input: subject, left: 20, top: 300 }]).png().toBuffer();
    seams.azureImages = () => ({ generateAzureImage: async () => ({ imageBase64: png.toString('base64'), mimeType: 'image/png', usage: null }) });
    const sent = [];
    const result = await executeImageGenTool({ prompt: 'a bee' }, (type, data) => sent.push({ type, data }), REQ, { userId: 'u1', conversationId: 'c1' });
    assert.match(result.imageUrl, /--generated-image\.png#focus=\d+,\d+$/);
    assert.strictEqual(result.images[0].imageUrl, result.imageUrl);
    assert.ok(!sent[0].data.url.includes('#'), sent[0].data.url);
});

test('count makes several images in one call', async (t) => {
    requests.length = 0;
    useAzure(t);
    const sent = [];
    const result = await executeImageGenTool({ prompt: 'a bee', count: 3 }, (type, data) => sent.push({ type, data }), REQ, { userId: 'u1' });
    assert.strictEqual(result.count, 3);
    assert.strictEqual(requests.length, 3);
    assert.strictEqual(sent.filter((s) => s.type === 'image').length, 3);
    assert.ok(!('remaining' in sent[0].data) && 'remaining' in sent[2].data, 'what is left shows under the last image');
});

test('incognito: the image is shown once and nothing is stored or registered', async (t) => {
    const { uploads, registered } = useAzure(t);
    const sent = [];
    const result = await executeImageGenTool({ prompt: 'a bee' }, (type, data) => sent.push({ type, data }), REQ, { userId: 'u1', conversationId: null, incognito: true });
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.imageUrl, null);
    assert.strictEqual(result.ref, null);
    assert.deepStrictEqual(uploads, []);
    assert.deepStrictEqual(registered, []);
    assert.strictEqual(sent.length, 1);
});

test('a used-up image limit tells the model to stop and carries the reset time for the card', async (t) => {
    requests.length = 0;
    const { usage } = useAzure(t);
    limitReached = { window: 'day', limit: 5, used: 5, message: 'You have reached your image limit (5 per 24 hours).', resetAt: '2026-11-28T09:00:00.000Z' };
    try {
        const sent = [];
        const result = await executeImageGenTool({ prompt: 'a bee' }, (type, data) => sent.push({ type, data }), REQ);
        assert.strictEqual(result.success, undefined);
        assert.match(result.error, /reached their image limit/);
        assert.match(result.error, /Do NOT attempt to generate images using code/);
        assert.deepStrictEqual(result.limitReached, { window: 'day', limit: 5, resetAt: '2026-11-28T09:00:00.000Z' });
        assert.deepStrictEqual(sent, []);
        assert.strictEqual(requests.length + usage.length, 0, 'nothing generated, nothing billed');
    } finally {
        limitReached = null;
    }
});

test('an unexpected failure of the limit check is not turned into a tool answer', async (t) => {
    useAzure(t);
    seams.imageQuota = () => ({ reserveImages: async () => { throw new Error('database down'); } });
    await assert.rejects(executeImageGenTool({ prompt: 'a bee' }, () => {}, REQ), /database down/);
});

test('agent chat: one image event per image, and the image is kept for the answer without being sent again', async (t) => {
    useAzure(t);
    const { BUILTIN_TOOL_FAMILIES } = require('./builtinToolFamilies');
    const family = BUILTIN_TOOL_FAMILIES.find((f) => f.name === 'generate_image');
    const events = [];
    const kept = [];
    const previews = [];
    const result = await family.execute('generate_image', { prompt: 'a bee', filename: 'Meadow bee', count: 2 }, {
        userId: 'u1', orgId: 'org-1', conversationId: 'c1', req: REQ,
        send: (type) => events.push(type),
        onImageGenerated: (img) => kept.push(img),
        onViewImage: (part, name) => previews.push({ part, name }),
    });
    assert.deepStrictEqual(events, ['image', 'image']);
    assert.strictEqual(kept.length, 2);
    assert.deepEqual(kept.map((image) => image.filename), ['meadow-bee-1.png', 'meadow-bee-2.png']);
    assert.equal(previews.length, 2);
    assert.ok(previews.every(({ part }) => part.image_url.url.startsWith('data:image/jpeg;base64,')));
    assert.match(result.visualReview, /Inspect every new image/);
    assert.strictEqual(kept[0].ref, 'asset:img_0123456789abcdef01234567');
});
