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
const { _test } = require('../../../appStudio/builderTools');

test('the note asks for the defects, then a design review, within the real budget', () => {
    assert.ok(SCREENSHOT_REVIEW_NOTE.startsWith('[SCREENSHOT — machine-generated]'));
    assert.ok(SCREENSHOT_REVIEW_NOTE.indexOf('First the defects') < SCREENSHOT_REVIEW_NOTE.indexOf('judge it as a designer'));
    for (const point of ['one clear focal point', 'a visible type scale', 'rhythm between sections', 'depth where it matters', 'THIS app rather than a template', 'one bolder move']) {
        assert.ok(SCREENSHOT_REVIEW_NOTE.includes(point), point);
    }
    assert.ok(SCREENSHOT_REVIEW_NOTE.includes(`You have ${_test.MAX_SCREENSHOTS_PER_TURN} screenshots per turn`));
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
