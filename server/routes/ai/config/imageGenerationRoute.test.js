'use strict';

/**
 * The organisation's image generation card: which models its members may use
 * (by short key, never a deployment name) and its default limit; only an admin
 * of that organisation (or a platform admin) reads or changes it.
 *
 * Run: cd server && node --test routes/ai/config/imageGenerationRoute.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createImageGenerationRouter } = require('./imageGenerationRoute.mts');

const ALL = [
    { key: 'fast', id: 'gemini-3.1-flash-image-preview', provider: 'google', label: 'Fast' },
    { key: 'quality', id: 'gemini-3-pro-image-preview', provider: 'google', label: 'Quality' },
    { key: 'gpt-image-1.5', id: 'azure/img-hq', provider: 'azure', label: 'gpt-image-1.5' },
];

function app({ admin = true, platform = false } = {}) {
    const stored = { ids: [], serverIds: [] };
    const router = createImageGenerationRouter({
        requireAuth: (req, res, next) => next(),
        resolveTarget: async (req, requested) => (admin ? { orgId: String(requested || 'own-org') } : { status: 403, error: 'Org admin access required' }),
        imageModelsForOrg: async () => {
            const allowed = stored.ids.length ? ALL.filter((c) => stored.ids.includes(c.id)) : ALL;
            return { all: ALL, allowed, restricted: stored.ids.length > 0 };
        },
        imageModelsForServer: async () => ({ all: ALL, allowed: stored.serverIds.length ? ALL.filter(c => stored.serverIds.includes(c.id)) : ALL }),
        setServerAllowedIds: async ids => { stored.serverIds = [...ids]; },
        setAllowedIds: async (orgId, ids) => { stored.ids = [...ids]; stored.orgId = orgId; return ids; },
        orgLimits: async () => ({ day: 50 }),
    });
    const a = express();
    a.use(express.json());
    a.use((req, res, next) => { req.session = { user: { id: 'u1', role: platform ? 'admin' : 'member' } }; next(); });
    a.use(router);
    a.use((err, req, res, _next) => res.status(err.status || 500).json({ code: err.code, error: err.message }));
    return { a, stored };
}

async function call(a, method, path, body) {
    const server = a.listen(0);
    try {
        const { port } = server.address();
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
            method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
        });
        return { status: res.status, body: await res.json() };
    } finally {
        server.close();
    }
}

test('the card lists every model by key and label, with the organisation default limit', async () => {
    const { a } = app();
    const res = await call(a, 'GET', '/config/org-image-generation?orgId=o1');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.models.map((m) => [m.key, m.allowed]), [['fast', true], ['quality', true], ['gpt-image-1.5', true]]);
    assert.equal(res.body.restricted, false);
    assert.deepEqual(res.body.orgLimits, { day: 50 });
    assert.ok(!JSON.stringify(res.body).includes('img-hq'), 'no deployment name');
});

test('an admin narrows the models by key; the server stores the configured ids', async () => {
    const { a, stored } = app();
    const res = await call(a, 'PUT', '/config/org-image-generation', { orgId: 'o1', allowedModels: ['fast'] });
    assert.equal(res.status, 200);
    assert.deepEqual(stored.ids, ['gemini-3.1-flash-image-preview']);
    assert.equal(stored.orgId, 'o1');
    assert.equal(res.body.restricted, true);
});

test('an unknown key or no model at all is refused', async () => {
    const { a } = app();
    assert.equal((await call(a, 'PUT', '/config/org-image-generation', { allowedModels: ['ultra'] })).body.code, 'image_model_unknown');
    assert.equal((await call(a, 'PUT', '/config/org-image-generation', { allowedModels: [] })).body.code, 'image_models_empty');
});

test('someone who is not an admin of the organisation gets 403 and changes nothing', async () => {
    const { a, stored } = app({ admin: false });
    assert.equal((await call(a, 'GET', '/config/org-image-generation?orgId=o2')).status, 403);
    assert.equal((await call(a, 'PUT', '/config/org-image-generation', { orgId: 'o2', allowedModels: ['fast'] })).status, 403);
    assert.deepEqual(stored.ids, []);
});

test('the server selection requires platform access and stores configured ids', async () => {
    const path = '/config/image-generation';
    const azure = ALL[2].id;
    const orgAdmin = app();
    assert.equal((await call(orgAdmin.a, 'GET', path)).status, 403);
    assert.equal((await call(orgAdmin.a, 'PUT', path, { allowedModels: [azure] })).status, 403);
    assert.deepEqual(orgAdmin.stored.serverIds, []);

    const { a, stored } = app({ platform: true });
    assert.equal((await call(a, 'PUT', path, { allowedModels: ['azure/missing'] })).body.code, 'image_model_unknown');
    assert.equal((await call(a, 'PUT', path, { allowedModels: [] })).status, 400);
    assert.equal((await call(a, 'PUT', path, { allowedModels: [azure] })).status, 200);
    assert.deepEqual(stored.serverIds, [azure]);
    const read = await call(a, 'GET', path);
    assert.deepEqual(read.body.models.filter(m => m.allowed).map(m => m.id), [azure]);

    assert.equal((await call(a, 'PUT', path, { allowedModels: ALL.map(m => m.id) })).status, 200);
    assert.deepEqual(stored.serverIds, []);
});
