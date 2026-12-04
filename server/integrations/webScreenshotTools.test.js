'use strict';

/**
 * web_screenshot (integrations/webScreenshotTools.js): the tool call around the
 * capture, and deliverScreenshot, which browse_web shares. No browser: the
 * capture, the store and the review are injected.
 *
 * Run: node --test integrations/webScreenshotTools.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { WEB_SCREENSHOT_TOOLS, isWebScreenshotTool, executeWebScreenshotTool, deliverScreenshot, screenshotFilename } = require('./webScreenshotTools');
const { ScreenshotError } = require('../core/browser/pageScreenshot');

const BYTES = Buffer.from('not really a png');

/** @param {Partial<ReturnType<typeof shot>>} [over] */
function shot(over = {}) {
    return {
        bytes: BYTES, mimeType: 'image/png', width: 1366, height: 900, viewport: 'desktop', fullPage: false, clipped: false,
        scrolledTo: null, finalUrl: 'https://www.nu.nl/', title: 'NU.nl', httpStatus: 200, consent: { dismissed: true, choice: 'reject', label: 'Alles weigeren' },
        ...over,
    };
}

function makeDeps(over = {}) {
    const seen = { capture: [], store: [], review: 0 };
    const deps = {
        capture: async (args) => { seen.capture.push(args); return shot(); },
        storeImage: async (image, owner) => { seen.store.push({ image, owner }); return { imageUrl: '/api/images/x.png', ref: 'img_123' }; },
        reviewUrl: async () => { seen.review += 1; return 'data:image/jpeg;base64,AAAA'; },
        tiles: async (s) => ({ tiles: [s.bytes], coveredHeight: s.height }),
        isBackendUnavailable: (err) => err && err.code === 'browser_backend_unavailable',
        ...over,
    };
    return { deps, seen };
}

function makeContext(over = {}) {
    const events = [];
    const kept = [];
    const viewed = [];
    return {
        context: {
            send: (type, data) => events.push({ type, data }),
            onImageGenerated: (img) => kept.push(img),
            onViewImage: (part, name) => viewed.push({ part, name }),
            userId: 'u1', orgId: 'o1', conversationId: 'c1',
            ...over,
        },
        events, kept, viewed,
    };
}

test('the tool: one function named web_screenshot that needs a url', () => {
    assert.strictEqual(WEB_SCREENSHOT_TOOLS.length, 1);
    const fn = WEB_SCREENSHOT_TOOLS[0].function;
    assert.strictEqual(fn.name, 'web_screenshot');
    assert.deepStrictEqual(fn.parameters.required, ['url']);
    assert.deepStrictEqual(fn.parameters.properties.viewport.enum, ['desktop', 'tablet', 'mobile']);
    assert.strictEqual(isWebScreenshotTool('web_screenshot'), true);
    assert.strictEqual(isWebScreenshotTool('browse_web'), false);
});

test('a screenshot is shown in the chat, kept with the answer, stored and shown to a model that can see', async () => {
    const { deps, seen } = makeDeps();
    const { context, events, kept, viewed } = makeContext();
    const result = await executeWebScreenshotTool('web_screenshot', { url: 'https://www.nu.nl', viewport: 'mobile', scroll_to: 'Sport' }, context, deps);

    assert.deepStrictEqual(seen.capture[0], { url: 'https://www.nu.nl', viewport: 'mobile', fullPage: undefined, scrollTo: 'Sport' });
    assert.strictEqual(seen.store[0].owner.userId, 'u1');
    assert.strictEqual(seen.store[0].owner.privateOnly, true);
    assert.strictEqual(seen.store[0].owner.filename, 'screenshot-nu-nl.png');

    const image = events.find((e) => e.type === 'image');
    assert.ok(image, 'the picture is sent to the chat at once');
    assert.strictEqual(image.data.data, BYTES.toString('base64'));
    assert.strictEqual(image.data.ref, 'img_123');
    assert.strictEqual(kept[0].url, '/api/images/x.png');
    assert.strictEqual(viewed.length, 1);
    assert.match(viewed[0].name, /Screenshot of https:\/\/www\.nu\.nl\//);

    assert.strictEqual(result.filename, 'screenshot-nu-nl.png');
    assert.strictEqual(result.ref, 'img_123');
    assert.strictEqual(result.cookieBanner, 'closed (refused)');
    assert.match(result.shown, /already displayed/);
    assert.match(result.visualReview, /attached to the latest message/);
});

test('a model that cannot see is told not to describe the picture', async () => {
    const { deps, seen } = makeDeps();
    const { context } = makeContext({ onViewImage: null });
    const result = await executeWebScreenshotTool('web_screenshot', { url: 'https://example.com', filename: 'Voorpagina NU' }, context, deps);
    assert.strictEqual(seen.review, 0);
    assert.match(result.visualReview, /cannot see this picture/);
    assert.strictEqual(result.filename, 'voorpagina-nu.png');
});

test('notes: a cut full page, a scroll phrase that was not found, an error page', async () => {
    const { deps } = makeDeps({ capture: async () => shot({ fullPage: true, clipped: true, height: 12000, mimeType: 'image/jpeg', scrolledTo: false, httpStatus: 404 }) });
    const { context } = makeContext();
    const result = await executeWebScreenshotTool('web_screenshot', { url: 'https://example.com' }, context, deps);
    assert.match(result.note, /cut at 12000 px/);
    assert.match(result.scrollTo, /not found/);
    assert.match(result.warning, /HTTP 404/);
    assert.strictEqual(result.filename, 'screenshot-nu-nl.jpg');
});

test('failures: a refused page, no browser backend, anything else', async () => {
    const { context } = makeContext();
    const refused = makeDeps({ capture: async () => { throw new ScreenshotError('blocked', 'Refused: this address is private or internal and cannot be opened.'); } });
    assert.deepStrictEqual(await executeWebScreenshotTool('web_screenshot', { url: 'http://10.0.0.1/' }, context, refused.deps), { error: 'Refused: this address is private or internal and cannot be opened.' });

    const noBackend = makeDeps({ capture: async () => { const e = new Error('no browser'); e.code = 'browser_backend_unavailable'; throw e; } });
    assert.match((await executeWebScreenshotTool('web_screenshot', { url: 'https://example.com' }, context, noBackend.deps)).error, /no browser backend/);

    const other = makeDeps({ capture: async () => { throw new Error('Target closed\nat line 2'); } });
    assert.strictEqual((await executeWebScreenshotTool('web_screenshot', { url: 'https://example.com' }, context, other.deps)).error, 'Could not take the screenshot: Target closed');
    assert.deepStrictEqual(await executeWebScreenshotTool('other_tool', {}, context, other.deps), { error: 'Unknown tool: other_tool' });
});

test('deliverScreenshot: without a user nothing is stored; a failed store still shows the picture', async () => {
    const { deps, seen } = makeDeps({ storeImage: async () => { throw new Error('disk full'); } });
    const anon = makeContext({ userId: null, onViewImage: null });
    const one = await deliverScreenshot({ bytes: BYTES, mimeType: 'image/png', filename: 'a.png', label: 'A', width: 10, height: 10 }, anon.context, deps);
    assert.strictEqual(seen.store.length, 0);
    assert.deepStrictEqual({ ref: one.ref, shown: one.shownToUser }, { ref: null, shown: true });

    const failing = makeContext({ onViewImage: null });
    const two = await deliverScreenshot({ bytes: BYTES, mimeType: 'image/png', filename: 'b.png', label: 'B', width: 10, height: 10 }, failing.context, deps);
    assert.strictEqual(two.imageUrl, null);
    assert.strictEqual(failing.events.filter((e) => e.type === 'image').length, 1);
    assert.strictEqual(failing.kept.length, 1, 'small enough to keep inline');
});

test('deliverScreenshot: a big picture without a stored copy is shown but not kept inline in the answer', async () => {
    const big = Buffer.alloc(3 * 1024 * 1024);
    const { deps } = makeDeps();
    const { context, kept, events } = makeContext({ userId: null, onViewImage: null });
    await deliverScreenshot({ bytes: big, mimeType: 'image/jpeg', filename: 'big.jpg', label: 'Big', width: 10, height: 10 }, context, deps);
    assert.strictEqual(events.length, 1);
    assert.strictEqual(kept.length, 0);
});

test('deliverScreenshot: a tall picture reaches the model as tiles, top to bottom', async () => {
    const { deps, seen } = makeDeps({ tiles: async () => ({ tiles: [BYTES, BYTES, BYTES], coveredHeight: 4800 }) });
    const { context, viewed } = makeContext();
    const delivered = await deliverScreenshot({ bytes: BYTES, mimeType: 'image/jpeg', filename: 't.jpg', label: 'Tall', width: 1366, height: 12000 }, context, deps);
    assert.strictEqual(seen.review, 3);
    assert.deepStrictEqual(viewed.map((v) => v.name), ['Tall (part 1 of 3, top to bottom)', 'Tall (part 2 of 3, top to bottom)', 'Tall (part 3 of 3, top to bottom)']);
    assert.strictEqual(delivered.modelSawHeight, 4800);
});

test('screenshotFilename: the asked name, else the host without www', () => {
    assert.strictEqual(screenshotFilename('Mijn pagina.png', 'https://example.com', 'image/png'), 'mijn-pagina.png');
    assert.strictEqual(screenshotFilename(null, 'https://www.rijksoverheid.nl/x', 'image/jpeg'), 'screenshot-rijksoverheid-nl.jpg');
    assert.strictEqual(screenshotFilename(undefined, 'not a url', 'image/png'), 'screenshot-page.png');
});

test('modelTiles: a short picture is one tile; a tall one is cut top down, at most four', async () => {
    const sharp = require('sharp');
    const { modelTiles } = require('./webScreenshotTools')._internals;
    const png = (width, height) => sharp({ create: { width, height, channels: 3, background: '#3366cc' } }).png().toBuffer();
    const short = { bytes: await png(500, 700), mimeType: 'image/png', filename: 's.png', label: 'S', width: 500, height: 700 };
    assert.deepStrictEqual((await modelTiles(short)).coveredHeight, 700);
    assert.strictEqual((await modelTiles(short)).tiles.length, 1);
    const tall = { bytes: await png(500, 3000), mimeType: 'image/png', filename: 't.png', label: 'T', width: 500, height: 3000 };
    const cut = await modelTiles(tall);
    assert.strictEqual(cut.tiles.length, 4);
    assert.strictEqual(cut.coveredHeight, 2400);
    assert.deepStrictEqual(await sharp(cut.tiles[0]).metadata().then((m) => [m.width, m.height, m.format]), [500, 600, 'jpeg']);
});
