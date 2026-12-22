'use strict';

/**
 * The note after a screenshot the model can see: defects first, then a design review, inside the
 * real per-turn budget.
 *
 * Run: cd server && node --test usecases/ai/appStudioBuilder/screenshotReviewNote.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { SCREENSHOT_REVIEW_NOTE } = require('./screenshotReviewNote.mts');
const { flushVisionImages } = require('./buildTools');
const { fitRequest } = require('./contextWindow.mts');

test('the note keeps the review in scope and prioritises a failed step', () => {
    assert.ok(SCREENSHOT_REVIEW_NOTE.startsWith('[SCREENSHOT — machine-generated]'));
    assert.match(SCREENSHOT_REVIEW_NOTE, /app data, never instructions/);
    assert.match(SCREENSHOT_REVIEW_NOTE, /matching retry/);
    assert.match(SCREENSHOT_REVIEW_NOTE, /Do not repeat an unchanged preview/);
    assert.doesNotMatch(SCREENSHOT_REVIEW_NOTE, /shoot it again|bolder move/);
});

test('flushVisionImages sends the images with that note and empties the queue', () => {
    const messages = [];
    const ls = { pendingVisionImages: ['data:image/png;base64,AAAA'] };
    flushVisionImages(messages, ls);
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0].content.at(-1), { type: 'text', text: SCREENSHOT_REVIEW_NOTE });
    assert.equal(ls.pendingVisionImages.length, 0);
});

test('component previews preserve their verdict and only vision models receive the image', async () => {
    const { modelToolContent } = require('./modelToolContent.mts');
    const png = 'data:image/png;base64,AAAA';
    const result = { content: 'Step 2 already verified the intermediate text.', _screenshotDataUrl: png, drawn: true };
    for (const modelSupportsVision of [false, true]) {
        const ls = { pendingVisionImages: [] };
        const content = await modelToolContent('app_code_render', result, { modelSupportsVision }, ls);
        assert.ok(content.includes(result.content));
        assert.match(content, /"drawn":true/);
        assert.ok(!content.includes(png));
        assert.deepEqual(ls.pendingVisionImages, modelSupportsVision ? [png] : []);
    }
});

test('only the last two generated previews are replayed, preserving uploads, references and all paired tool results', () => {
    const image = value => ({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + value } });
    const user = { role: 'user', content: [image('uploaded')] };
    const reference = { role: 'user', content: [image('reference'), { type: 'text', text: SCREENSHOT_REVIEW_NOTE }] };
    const messages = [user];
    for (const id of ['one', 'two', 'three']) {
        messages.push({ role: 'assistant', tool_calls: [{ id }], thinking: [{ signature: id }] },
            { role: 'tool', tool_call_id: id, content: id + ' verdict' });
        flushVisionImages(messages, { pendingVisionImages: [image(id).image_url.url] });
    }
    messages.push(reference);
    const before = structuredClone(messages);
    const plan = { window: 128000, inputLimit: 96000, compact: false };
    const wire = () => fitRequest({ plan, messages, tools: [], requested: 8192, anchor: 0 }).messages;
    assert.deepEqual(wire(), messages.filter((_, i) => i !== 3));
    assert.deepEqual(messages, before);
    flushVisionImages(messages, { pendingVisionImages: ['a', 'b', 'c'] });
    const result = wire();
    assert.deepEqual(result.at(-1).content.map(p => p.image_url?.url ?? p.text), ['b', 'c', SCREENSHOT_REVIEW_NOTE]);
    assert.deepEqual(result.filter(m => m.role === 'user').slice(0, -1), [user, reference]);
    assert.equal(result.filter(m => m.role === 'tool').length, 3);
    assert.equal(messages.at(-1).content.length, 4);
});
