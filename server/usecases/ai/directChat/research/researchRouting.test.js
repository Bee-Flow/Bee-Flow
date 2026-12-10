/**
 * Where an Investigate run may route its role models (./researchRouting.mts): never further than the turn's own
 * model (an external provider after a local one, a non-EU tier in EU mode, a model without vision for images).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchRouting.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { holdsImages, makeRoutingGuard } = require('./researchRouting.mts');

const LOCAL = { providerType: 'ollama' };
const CLOUD = { providerType: 'openai' };
const isExternal = (config) => config === CLOUD;
const vision = (yes) => ({ supportsVision: () => yes });

test('holdsImages: image parts in any message, text alone is not', () => {
    assert.equal(holdsImages([{ role: 'user', content: 'plain' }]), false);
    assert.equal(holdsImages([{ role: 'user', content: [{ type: 'text', text: 'x' }] }]), false);
    assert.equal(holdsImages([{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: 'data:' } }] }]), true);
    assert.equal(holdsImages([{ role: 'assistant', content: [null, { type: 'image' }] }]), true);
});

test('a local turn: no external role model; an external turn: any', () => {
    const local = makeRoutingGuard({ turnModel: { config: LOCAL } }, { isExternal, euTiers: null, needsVision: false }, ['swarm']);
    assert.equal(local.allows('fast', { modelId: 'a', config: CLOUD, adapter: vision(true) }), false);
    assert.equal(local.allows('fast', { modelId: 'a', config: LOCAL, adapter: vision(true) }), true);
    const cloud = makeRoutingGuard({ turnModel: { config: CLOUD } }, { isExternal, euTiers: null, needsVision: false }, ['swarm']);
    assert.equal(cloud.allows('fast', { modelId: 'a', config: CLOUD, adapter: vision(true) }), true);
});

test('EU mode: an EU-routed turn takes only EU-routed tiers, by the key the model is stored under', () => {
    const eu = { swarm: { modelId: 'eu-s' }, pro: { modelId: 'eu-p' } };
    const guard = makeRoutingGuard({ turnModel: { config: CLOUD } }, { isExternal, euTiers: eu, needsVision: false }, ['swarm']);
    assert.equal(guard.allows('pro', { modelId: 'eu-p', config: CLOUD, adapter: vision(true) }), true);
    assert.equal(guard.allows('fast', { modelId: 'f', config: CLOUD, adapter: vision(true) }), false);
});

test('images: only models that read them; an adapter without the check does not', () => {
    const guard = makeRoutingGuard({ turnModel: { config: CLOUD } }, { isExternal, euTiers: null, needsVision: true }, ['swarm']);
    assert.equal(guard.allows('fast', { modelId: 'a', config: CLOUD, adapter: vision(false) }), false);
    assert.equal(guard.allows('fast', { modelId: 'a', config: CLOUD, adapter: {} }), false);
    assert.equal(guard.allows('thinking', { modelId: 'b', config: CLOUD, adapter: vision(true) }), true);
});
