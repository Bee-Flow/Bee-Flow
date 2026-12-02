// @typecheck
/**
 * Page pictures with the Privacy Shield on, checked pixel by pixel (./showPages.mts, ./mask.mts,
 * ./render.mts). The fixture PDF (testUtils/pagePictureFixtures.mts) puts a name, an IBAN and an
 * e-mail address at known coordinates; where each is drawn is computed here from pdfkit's own
 * numbers, never from the code under test. The jobs run on this thread (timeout 0).
 *
 * Run: cd server && node --test core/documents/pagePictures/masking.pixels.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { A4, quotePdf, stubDetector, stubTokeniser } = require('../../../testUtils/pagePictureFixtures.mts');
const { runPagePicturesJob } = require('./job.mts');
const { showPages } = require('./showPages.mts');
const { VALUE_FILL, VALUE_INK, PICTURE_FILL, PICTURE_INK, COVER_PAD } = require('./render.mts');

const LONG_EDGE = 1024;
const SCALE = LONG_EDGE / A4.h;
const ON = { on: true, unknown: false, shield: null };
const OFF = { on: false, unknown: false, shield: null };
const LIMITS = { longEdge: LONG_EDGE, textLongEdge: LONG_EDGE, maxPixels: 4_000_000, regionMaxScale: 6 };
const runJob = (/** @type {string} */ h, /** @type {Buffer} */ b, /** @type {Record<string, unknown>} */ a) => runPagePicturesJob(h, b, a, { timeoutMs: 0 });

/** @param {any} fixture @param {Record<string, unknown>} [over] */
function maskDeps(fixture, over = {}) {
    /** @type {Record<string, string>} */
    const map = {};
    return { tokenMap: map, detect: stubDetector(fixture.values), tokenise: stubTokeniser(map), ...over };
}

/** @param {Buffer} png */
async function pixels(png) {
    const { loadImage, createCanvas } = require('@napi-rs/canvas');
    const img = await loadImage(png);
    const c = createCanvas(img.width, img.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return { width: img.width, height: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
}

/** @param {string} hex */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Whether a pixel lies on the line between the cover's fill and its label ink (anti-aliased label pixels included). */
function isCoverColour(/** @type {number[]} */ px, /** @type {string} */ fill, /** @type {string} */ ink) {
    const a = rgb(fill);
    const b = rgb(ink);
    const d = b.map((v, i) => v - (a[i] ?? 0));
    const len2 = d.reduce((s, v) => s + v * v, 0);
    const t = Math.max(0, Math.min(1, d.reduce((s, v, i) => s + v * ((px[i] ?? 0) - (a[i] ?? 0)), 0) / len2));
    return a.every((v, i) => Math.abs(v + t * (d[i] ?? 0) - (px[i] ?? 0)) <= 6);
}

/** The pixel rectangle where a pdfkit text run puts ink: from its top for one font size, its own width. */
function glyphRect(/** @type {{ x: number, y: number, size: number, width: number }} */ v) {
    return { x0: Math.ceil(v.x * SCALE), y0: Math.ceil(v.y * SCALE), x1: Math.floor((v.x + v.width) * SCALE), y1: Math.floor((v.y + v.size) * SCALE) };
}

function each(/** @type {{ x0: number, y0: number, x1: number, y1: number }} */ r, /** @type {(x: number, y: number) => void} */ fn) {
    for (let y = r.y0; y < r.y1; y += 1) for (let x = r.x0; x < r.x1; x += 1) fn(x, y);
}

const at = (/** @type {{ width: number, data: Uint8ClampedArray }} */ img, /** @type {number} */ x, /** @type {number} */ y) => {
    const i = (y * img.width + x) * 4;
    return [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0];
};

test('every pixel where a value is drawn is cover colour, and the label is the conversation token', async () => {
    const fixture = await quotePdf();
    const deps = maskDeps(fixture);
    const result = await showPages(fixture.bytes, { pages: [1] }, ON, { runJob, limits: LIMITS, maskDeps: async () => deps });
    assert.deepStrictEqual(result.notShown, []);
    assert.deepStrictEqual(result.shown, [{ page: 1, covered: 3 }]);
    const img = await pixels(/** @type {Buffer} */ (result.pictures[0]?.png));
    for (const v of fixture.values) {
        let inkLabel = 0;
        let fill = 0;
        let all = 0;
        const fillRgb = rgb(VALUE_FILL);
        each(glyphRect(v), (x, y) => {
            const px = at(img, x, y);
            assert.ok(isCoverColour(px, VALUE_FILL, VALUE_INK), `${v.text}: pixel ${x},${y} is ${px} inside its box`);
            if ((px[0] ?? 0) > 200) inkLabel += 1;
            if (px.every((c, i) => c === fillRgb[i])) fill += 1;
            all += 1;
        });
        assert.ok(inkLabel > 10, `${v.text}: its label is drawn inside the cover`);
        assert.ok(fill > all / 2, `${v.text}: the cover fill is most of its box`);
    }
    const fresh = maskDeps(fixture);
    const plans = await planFor(fixture, fresh);
    const labels = new Set(plans.flatMap((/** @type {any} */ p) => (p.ok ? p.boxes.map((/** @type {any} */ b) => b.label) : [])));
    assert.deepStrictEqual([...labels].sort(), Object.keys(fresh.tokenMap).sort());
    assert.deepStrictEqual(deps.tokenMap, { '[person_1]': 'Jan Jansen', '[iban_1]': 'NL91 ABNA 0417 1643 00', '[email_1]': 'jan.jansen@example.com' });
});

/** @param {any} fixture @param {any} deps */
async function planFor(fixture, deps) {
    const { planPages } = require('./mask.mts');
    const analysed = /** @type {any} */ (await runJob('pages.analyse', fixture.bytes, { pages: [1] }));
    return planPages(analysed.pages, deps);
}

test('the covered picture differs from the plain one only inside the covers and their padding', async () => {
    const fixture = await quotePdf();
    const masked = await showPages(fixture.bytes, { pages: [1] }, ON, { runJob, limits: LIMITS, maskDeps: async () => maskDeps(fixture) });
    const plain = await showPages(fixture.bytes, { pages: [1] }, OFF, { runJob, limits: LIMITS, maskDeps: async () => { throw new Error('not asked with the shield off'); } });
    const a = await pixels(/** @type {Buffer} */ (masked.pictures[0]?.png));
    const b = await pixels(/** @type {Buffer} */ (plain.pictures[0]?.png));
    assert.strictEqual(a.width, b.width);
    const analysed = /** @type {any} */ (await runJob('pages.analyse', fixture.bytes, { pages: [1] }));
    const items = analysed.pages[0].items.filter((/** @type {any} */ i) => fixture.values.some((/** @type {any} */ v) => v.text === i.s));
    const pad = COVER_PAD + 1;
    const inside = (/** @type {number} */ x, /** @type {number} */ y) => items.some((/** @type {any} */ i) => x >= i.box[0] * a.width - pad && x <= i.box[2] * a.width + pad && y >= i.box[1] * a.height - pad && y <= i.box[3] * a.height + pad);
    let changedOutside = 0;
    let changedInside = 0;
    for (let y = 0; y < a.height; y += 1) {
        for (let x = 0; x < a.width; x += 1) {
            const i = (y * a.width + x) * 4;
            const same = a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2];
            if (same) continue;
            if (inside(x, y)) changedInside += 1; else changedOutside += 1;
        }
    }
    assert.strictEqual(changedOutside, 0);
    assert.ok(changedInside > 1000);
    const word = glyphRect(fixture.neighbour);
    let dark = 0;
    each(word, (x, y) => { if ((at(b, x, y)[0] ?? 255) < 100) dark += 1; });
    assert.ok(dark > 30, 'the neighbouring plain word is drawn, and left as it is');
});

test('an embedded picture is covered with the shield on and shown as it is with it off', async () => {
    const fixture = await quotePdf({ logo: true });
    const box = /** @type {{ x: number, y: number, w: number, h: number }} */ (fixture.logoBox);
    const r = { x0: Math.ceil(box.x * SCALE) + 2, y0: Math.ceil(box.y * SCALE) + 2, x1: Math.floor((box.x + box.w) * SCALE) - 2, y1: Math.floor((box.y + box.h) * SCALE) - 2 };
    const on = await showPages(fixture.bytes, { pages: [1] }, ON, { runJob, limits: LIMITS, maskDeps: async () => maskDeps(fixture) });
    const covered = await pixels(/** @type {Buffer} */ (on.pictures[0]?.png));
    each(r, (x, y) => assert.ok(isCoverColour(at(covered, x, y), PICTURE_FILL, PICTURE_INK), `logo pixel ${x},${y}`));
    const off = await showPages(fixture.bytes, { pages: [1] }, OFF, { runJob, limits: LIMITS, maskDeps: async () => maskDeps(fixture) });
    const shown = await pixels(/** @type {Buffer} */ (off.pictures[0]?.png));
    let orange = 0;
    each(r, (x, y) => { const [red, green, blue] = at(shown, x, y); if ((red ?? 0) > 200 && (green ?? 0) > 60 && (green ?? 0) < 120 && (blue ?? 0) < 40) orange += 1; });
    assert.ok(orange > 500, 'the logo itself is in the picture with the shield off');
});

test('a close-up (region) and a contact sheet are covered too', async () => {
    const fixture = await quotePdf();
    const region = { page: 1, x: 0.05, y: 0.08, w: 0.6, h: 0.25 };
    const close = await showPages(fixture.bytes, { pages: [1], region }, ON, { runJob, limits: LIMITS, maskDeps: async () => maskDeps(fixture) });
    const img = await pixels(/** @type {Buffer} */ (close.pictures[0]?.png));
    const v = /** @type {any} */ (fixture.values[0]);
    const sx = img.width / (region.w * A4.w);
    const sy = img.height / (region.h * A4.h);
    each({ x0: Math.ceil((v.x - region.x * A4.w) * sx), y0: Math.ceil((v.y - region.y * A4.h) * sy), x1: Math.floor((v.x + v.width - region.x * A4.w) * sx), y1: Math.floor((v.y + v.size - region.y * A4.h) * sy) },
        (x, y) => assert.ok(isCoverColour(at(img, x, y), VALUE_FILL, VALUE_INK), `close-up pixel ${x},${y}`));
    const sheet = await showPages(fixture.bytes, { pages: [1, 2], sheet: true }, ON, { runJob, limits: LIMITS, maskDeps: async () => maskDeps(fixture) });
    assert.strictEqual(sheet.pictures.length, 1);
    assert.deepStrictEqual(sheet.pictures[0]?.pages, [1, 2]);
    assert.deepStrictEqual(sheet.shown.map((s) => s.page), [1, 2]);
});

test('fail closed: the page is not shown, with a reason, when it cannot be guaranteed', async (t) => {
    const fixture = await quotePdf({ scannedPage: true, outlinedPage: true });
    const run = (/** @type {Record<string, unknown>} */ over, /** @type {number[]} */ pages = [1]) => showPages(fixture.bytes, { pages }, ON, { runJob, limits: LIMITS, maskDeps: async () => maskDeps(fixture, over) });
    await t.test('the detector is down or degraded', async () => {
        const r = await run({ detect: async () => ({ ok: false }) });
        assert.deepStrictEqual(r.notShown, [{ page: 1, reason: 'detection_unavailable' }]);
        assert.strictEqual(r.pictures.length, 0);
    });
    await t.test('the detector throws', async () => {
        const r = await run({ detect: async () => { throw new Error('guard down'); } });
        assert.deepStrictEqual(r.notShown, [{ page: 1, reason: 'detection_unavailable' }]);
    });
    await t.test('a value replaced on the page cannot be found in its text layer', async () => {
        const r = await run({ tokenMap: { '[person_9]': 'Pieter Post' }, expectedTokens: () => ['[person_9]'] });
        assert.deepStrictEqual(r.notShown, [{ page: 1, reason: 'value_not_located' }]);
    });
    await t.test('a token on the page whose value is no longer known', async () => {
        const r = await run({ expectedTokens: () => ['[person_7]'] });
        assert.deepStrictEqual(r.notShown, [{ page: 1, reason: 'value_unknown' }]);
    });
    await t.test('the policy blocks personal data', async () => {
        const r = await run({ blockPolicy: true });
        assert.deepStrictEqual(r.notShown, [{ page: 1, reason: 'blocked_by_policy' }]);
    });
    await t.test('a scanned page and a page of outlined text', async () => {
        const r = await run({}, [3, 4]);
        assert.deepStrictEqual(r.notShown, [{ page: 3, reason: 'image_like' }, { page: 4, reason: 'image_like' }]);
    });
    await t.test('a page with nothing to cover is shown, the failed one is not', async () => {
        const r = await run({ detect: async (/** @type {string} */ text) => (text.includes('Jan Jansen') ? { ok: false } : { ok: true, entities: [] }) }, [1, 2]);
        assert.deepStrictEqual(r.shown, [{ page: 2, covered: 0 }]);
        assert.deepStrictEqual(r.notShown, [{ page: 1, reason: 'detection_unavailable' }]);
    });
});

test('a known value of the conversation is covered without the detector finding it', async () => {
    const fixture = await quotePdf();
    const deps = maskDeps(fixture, { detect: async () => ({ ok: true, entities: [] }), tokenMap: { '[person_3]': 'Jan Jansen' } });
    const r = await showPages(fixture.bytes, { pages: [1] }, ON, { runJob, limits: LIMITS, maskDeps: async () => deps });
    assert.deepStrictEqual(r.shown, [{ page: 1, covered: 1 }]);
    const img = await pixels(/** @type {Buffer} */ (r.pictures[0]?.png));
    each(glyphRect(/** @type {any} */ (fixture.values[0])), (x, y) => assert.ok(isCoverColour(at(img, x, y), VALUE_FILL, VALUE_INK)));
});

test('pages outside the file are named, not drawn', async () => {
    const fixture = await quotePdf();
    const r = await showPages(fixture.bytes, { pages: [2, 3] }, OFF, { runJob, limits: LIMITS, maskDeps: async () => maskDeps(fixture) });
    assert.deepStrictEqual(r.notShown, [{ page: 3, reason: 'not_in_file' }]);
    assert.strictEqual(r.totalPages, 2);
});
