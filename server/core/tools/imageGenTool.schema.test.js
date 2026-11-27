'use strict';

/**
 * generate_image is built per turn: the models the organisation allows as
 * short keys (no deployment names), a fixed list of shapes without a default,
 * and a count capped by IMAGE_MAX_PER_CALL and by what the limit leaves.
 *
 * Run: cd server && node --test core/tools/imageGenTool.schema.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const userStore = require('../../stores/userStore');
const usageStore = require('../../stores/usageStore');
const allowed = require('../media/imageAllowedModels.mts');
const { imageGenToolsFor } = require('./imageGenTool');

const realAllowed = { ...allowed.seams };
test.afterEach(() => { Object.assign(allowed.seams, realAllowed); delete process.env.IMAGE_MAX_PER_CALL; });

const MODELS = [
    { id: 'gemini-3.1-flash-image-preview', label: 'Flash Image (Fast)', provider: 'google' },
    { id: 'gemini-3-pro-image-preview', label: 'Pro Image (Quality)', provider: 'google' },
    { id: 'azure/img-hq', label: 'gpt-image-1.5 (img-hq)', provider: 'azure', model: 'gpt-image-1.5' },
];

function setup(t, { models = MODELS, stored = null, limits = null, used = {} } = {}) {
    allowed.seams.imageModels = () => ({ listImageModels: async () => models });
    allowed.seams.configStore = () => ({ getConfig: async () => stored, setConfig: async () => {} });
    t.mock.method(userStore, 'getImageLimitInputs', async () => ({ userLimits: limits, groupLimits: [], orgLimits: null }));
    t.mock.method(usageStore, 'getUserImageCounts', async () => ({ hour: 0, day: 0, week: 0, month: 0, ...used }));
}

const params = (tools) => tools.find((x) => x.function.name === 'generate_image').function.parameters;

test('the models are short keys, never a deployment name, and the shapes have no default', async (t) => {
    setup(t);
    const tools = await imageGenToolsFor({ userId: 'u1', orgId: 'o1' });
    const p = params(tools);
    assert.deepEqual(p.properties.model.enum, ['fast', 'quality', 'gpt-image-1.5']);
    assert.ok(!JSON.stringify(tools).includes('img-hq'));
    assert.deepEqual(p.properties.aspect_ratio.enum, ['1:1', '16:9', '9:16', '4:3', '3:4']);
    assert.ok(!/Default: 1:1/.test(JSON.stringify(tools)));
    assert.ok(tools.some((x) => x.function.name === 'list_images'));
});

test('one allowed model: no model choice at all', async (t) => {
    setup(t, { stored: ['gemini-3.1-flash-image-preview'] });
    assert.equal(params(await imageGenToolsFor({ userId: 'u1', orgId: 'o1' })).properties.model, undefined);
});

test('count is capped by the per-call maximum and by what the limit leaves', async (t) => {
    setup(t, { limits: { day: 10 }, used: { day: 8 } });
    assert.equal(params(await imageGenToolsFor({ userId: 'u1', orgId: 'o1' })).properties.count.maximum, 2);
    setup(t, {});
    process.env.IMAGE_MAX_PER_CALL = '3';
    assert.equal(params(await imageGenToolsFor({ userId: 'u1', orgId: 'o1' })).properties.count.maximum, 3);
});

test('with nothing left the tool only takes a prompt and says the limit is used up', async (t) => {
    setup(t, { limits: { day: 5 }, used: { day: 5 } });
    const tools = await imageGenToolsFor({ userId: 'u1', orgId: 'o1' });
    assert.deepEqual(Object.keys(params(tools).properties), ['prompt']);
    assert.match(tools[0].function.description, /no images left/);
});

test('no configured model: no image tools', async (t) => {
    setup(t, { models: [] });
    assert.deepEqual(await imageGenToolsFor({ userId: 'u1', orgId: 'o1' }), []);
});
