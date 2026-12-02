'use strict';

/**
 * A generated avatar (routes/ai/avatarGenerateRoute.mts): only for a person
 * who may generate images, with a prompt that carries nothing of the account
 * but what the person typed, and a preview that is not stored.
 *
 * Run: cd server && node --test routes/ai/avatarGenerateRoute.test.js
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createAvatarGenerateRouter, buildAvatarPrompt, squareAvatarPng, AVATAR_STYLES } = require('./avatarGenerateRoute.mts');
const { dispatcher, limitersOn } = require('../../testUtils/routeHarness');

const pass = (req, res, next) => next();
const USER = { id: 'u1', organizationId: 'org1', username: 'tomk', displayName: 'Tom Kooy', email: 'tom@example.test' };

class ImageGenerationError extends Error {
    constructor(code, message) { super(message); this.name = 'ImageGenerationError'; this.code = code; }
}

function setup({ allowed = true, refuses = false, fail = null } = {}) {
    const state = { prompts: [], who: [], screened: [], resized: 0 };
    const router = createAvatarGenerateRouter({
        requireAuth: pass,
        imageAccess: async () => ({ allowed, orgId: 'org1' }),
        shieldRefuses: async (text) => { state.screened.push(text); return refuses; },
        generate: async ({ prompt, who, aspectRatio }) => {
            if (fail) throw fail;
            state.prompts.push(prompt);
            state.who.push(who);
            assert.equal(aspectRatio, '1:1');
            return { imageBase64: Buffer.from('raw-image').toString('base64'), mimeType: 'image/png' };
        },
        toAvatar: async () => { state.resized++; return Buffer.from('small-png'); },
    });
    const dispatch = dispatcher(router, { session: () => ({ user: { ...USER } }) });
    return { state, dispatch, router };
}

const generate = (dispatch, body) => dispatch({ method: 'POST', url: '/avatar/generate', body });

test('refused when image generation is not available to this person; nothing is generated', async () => {
    const { state, dispatch } = setup({ allowed: false });
    const res = await generate(dispatch, { style: 'pixel' });
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'avatar_generation_unavailable');
    assert.deepEqual(state.prompts, []);
});

test('with nothing typed: a neutral default subject, no name, username or e-mail in the prompt', async () => {
    const { state, dispatch } = setup();
    const res = await generate(dispatch, { style: 'watercolour' });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(state.prompts.length, 1);
    const prompt = state.prompts[0];
    assert.match(prompt, /watercolour/);
    assert.match(prompt, /friendly/);
    for (const personal of ['Tom', 'Kooy', 'tomk', 'tom@example.test', 'org1']) {
        assert.ok(!prompt.includes(personal), `the prompt carries ${personal}`);
    }
    assert.deepEqual(state.screened, [], 'nothing typed, nothing to screen');
});

test('the person\'s own text is the subject, screened by the Privacy Shield first', async () => {
    const { state, dispatch } = setup();
    const res = await generate(dispatch, { style: '3d', description: '  a fox with round glasses  ' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(state.screened, ['a fox with round glasses']);
    assert.match(state.prompts[0], /Subject: a fox with round glasses\./);
    assert.ok(!state.prompts[0].includes('Tom'));
});

test('text the organisation\'s shield refuses never reaches the image model', async () => {
    const { state, dispatch } = setup({ refuses: true });
    const res = await generate(dispatch, { style: 'line', description: 'my BSN 123456782' });
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.code, 'avatar_description_blocked');
    assert.deepEqual(state.prompts, []);
});

test('the answer is a small square preview; the account is not written (only "Use this" saves it)', async () => {
    const { state, dispatch } = setup();
    const session = { user: { ...USER } };
    const res = await dispatch({ method: 'POST', url: '/avatar/generate', body: { style: 'illustration' }, session });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.image, `data:image/png;base64,${Buffer.from('small-png').toString('base64')}`);
    assert.deepEqual(Object.keys(res.body), ['image']);
    assert.equal(state.resized, 1);
    assert.equal(session.user.avatar, undefined, 'the session avatar is untouched');
    assert.equal(state.who[0].user_id, 'u1', 'billed to the person like any image');
    assert.equal(state.who[0].organization_id, 'org1');
});

test('a used-up image limit is a 429; a provider failure a plain 502 without the provider\'s words', async () => {
    let { dispatch } = setup({ fail: new ImageGenerationError('limit_reached', 'You can create 5 images per day.') });
    let res = await generate(dispatch, { style: 'pixel' });
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.code, 'avatar_limit_reached');

    ({ dispatch } = setup({ fail: new ImageGenerationError('provider_error', 'upstream 500: quota project xyz') }));
    res = await generate(dispatch, { style: 'pixel' });
    assert.equal(res.statusCode, 502);
    assert.equal(res.body.code, 'avatar_generation_failed');
    assert.ok(!JSON.stringify(res.body).includes('xyz'));
});

test('the body is checked: a known style, a bounded description, no other keys', async () => {
    const { state, dispatch } = setup();
    for (const body of [{}, { style: 'oil' }, { style: 'pixel', description: 'x'.repeat(301) }, { style: 'pixel', name: 'Tom' }]) {
        const res = await generate(dispatch, body);
        assert.equal(res.statusCode, 400, JSON.stringify(body));
    }
    assert.deepEqual(state.prompts, []);
});

test('the route has a named per-user rate limit', () => {
    const { router } = setup();
    assert.deepEqual(limitersOn(router, 'post', '/avatar/generate'), ['avatar-generate']);
});

test('every style builds a square, text-free, centred prompt', () => {
    for (const style of AVATAR_STYLES) {
        const p = buildAvatarPrompt(style, '');
        assert.match(p, /Square image/);
        assert.match(p, /No text/);
        assert.match(p, /centred/);
    }
});

test('the stored avatar is a 256-pixel square PNG, whatever shape the model made', async () => {
    const sharp = require('sharp');
    const wide = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#88aaff' } }).jpeg().toBuffer();
    const png = await squareAvatarPng(wide);
    const meta = await sharp(png).metadata();
    assert.equal(meta.format, 'png');
    assert.equal(meta.width, 256);
    assert.equal(meta.height, 256);
});
