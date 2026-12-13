'use strict';
/**
 * What a render of one code component reads back from the page (./appStudioRenderCode.mts): the calls
 * the headless runtime kept and the text of the sealed frames; nothing on any other page.
 *
 * Run: cd server && node --test services/appStudioRenderCode.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readCodeOutcome, CODE_TEXT_MAX } = require('./appStudioRenderCode.mts');

const frame = (url, text) => ({ url: () => url, evaluate: async () => text });
const page = (calls, frames, drawn = { ok: true }, size) => {
    let n = 0;
    const root = { evaluate: async fn => fn(size) };
    const inner = { locator: selector => { assert.equal(selector, 'html'); return root; } };
    // The first evaluate reads the calls, the second the draw signal.
    return { evaluate: async () => (n++ === 0 ? calls : drawn), frames: () => frames, frameLocator: () => ({ frameLocator: () => inner }) };
};

test('only the inner document widths are reported, and a missing measurement stays unknown', async () => {
    const measure = size => readCodeOutcome(page([], [], { ok: true }, size)).then(x => x.layout);
    assert.deepEqual(await measure({ clientWidth: 358, scrollWidth: 489, title: 'Private row' }), { available: 358, content: 489 });
    assert.equal(await measure({ clientWidth: 0, scrollWidth: 0 }), undefined);
    assert.equal(await measure({ clientWidth: 340, scrollWidth: NaN }), undefined);
    assert.equal(await measure(undefined), undefined);
});

test('the calls and the text of the srcdoc frames come back; other frames are not read', async () => {
    const out = await readCodeOutcome(page([{ op: 'emit', name: 'go' }], [frame('https://appstudio-preview.beeflow.local/', 'the page'), frame('about:srcdoc', 'Week 12'), frame('about:srcdoc', 'second')]));
    assert.deepEqual(out, { text: 'Week 12\nsecond', calls: [{ op: 'emit', name: 'go' }], drawn: { ok: true } });
});

test('a page that drew no code component on its own gives nothing, and a long text is cut', async () => {
    assert.equal(await readCodeOutcome(page(null, [frame('about:srcdoc', 'x')])), null);
    const long = await readCodeOutcome(page([], [frame('about:srcdoc', 'y'.repeat(CODE_TEXT_MAX + 50))]));
    assert.equal(long.text.length, CODE_TEXT_MAX);
});

test('a page with a code component on its own waits for the frame to say it drew; any other page the fixed settle', async () => {
    const { settle } = require('./appStudioRenderCode.mts');
    const seen = [];
    const pageOf = (codeMode) => ({
        evaluate: async () => codeMode,
        waitForTimeout: async (ms) => { seen.push(['settle', ms]); },
        waitForFunction: async (_fn, _arg, opts) => { seen.push(['draw', opts.timeout]); },
    });
    await settle(pageOf(false), 500, 10000);
    await settle(pageOf(true), 500, 10000);
    assert.deepEqual(seen, [['settle', 500], ['draw', 10000]]);
});
