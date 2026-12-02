// @typecheck
/**
 * extract_file_images (./extractFileImagesTool.mts): pictures out of a PDF and an Office package,
 * stored as the owner's assets; signatures never, photos only when asked; only the caller's files.
 *
 * Run: cd server && node --test core/tools/extractFileImagesTool.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { Readable } = require('node:stream');
const { executeExtractFileImages } = require('./extractFileImagesTool.mts');
const { extractPdfPictures } = require('../documents/pagePictures/pdfPictures.mts');
const { runOoxmlJobInProcess } = require('../documents/ooxml/worker.mts');
const { openPackage } = require('../documents/ooxml/package.mts');
const { quotePdf, logoPng, signaturePng } = require('../../testUtils/pagePictureFixtures.mts');
const { layoutDeck } = require('../../testUtils/ooxmlPptxFixtures');

/** @param {Buffer} bytes @param {string} key */
function setup(bytes, key) {
    /** @type {string[]} */
    const reads = [];
    /** @type {any[]} */
    const stored = [];
    const deps = /** @type {any} */ ({
        storage: { isAvailable: () => true, streamFile: async (/** @type {string} */ k) => { reads.push(k); return { stream: Readable.from([bytes]), contentLength: bytes.length }; } },
        renderer: { renderOfficeToPdf: async () => ({ status: 'unavailable' }) },
        maxFileBytes: 50_000_000,
        perCall: 20,
        pdfPictures: async (/** @type {Buffer} */ b, /** @type {any} */ a) => {
            const r = await extractPdfPictures(b, a);
            return { images: r.images.map(({ png, ...rest }) => ({ ...rest, mimeType: 'image/png', bytes: Buffer.from(png) })), skipped: r.skipped };
        },
        officePictures: async (/** @type {Buffer} */ b, /** @type {any} */ a) => /** @type {any} */ ((await runOoxmlJobInProcess({ handler: 'media.pictures', buffer: b, args: a })).result),
        store: async (/** @type {Buffer} */ b, /** @type {string} */ mimeType, /** @type {string} */ filename, /** @type {any} */ owner) => {
            stored.push({ size: b.length, mimeType, filename, owner });
            return `asset:img_${String(stored.length).padStart(24, '0')}`;
        },
    });
    const ctx = /** @type {any} */ ({ userId: 'u1', conversationId: 'c1', orgId: 'o1', chatFiles: [{ name: key.split('/').pop(), kind: key.endsWith('.pdf') ? 'pdf' : 'presentation', state: 'readable', storageKey: key, format: key.split('.').pop() }] });
    return { deps, ctx, reads, stored };
}

test('a PDF: the logo is kept, the signature never, the photo only when asked', async () => {
    const fixture = await quotePdf({ logo: true, signature: true, scannedPage: true });
    const s = setup(fixture.bytes, 'users/u1/uploads/quote.pdf');
    const out = /** @type {any} */ (await executeExtractFileImages({}, s.ctx, s.deps));
    assert.deepStrictEqual(out.images.map((/** @type {any} */ i) => [i.page, i.likely, i.widthPx, i.heightPx, i.kind, i.hasAlpha]), [[1, 'logo', 240, 96, 'raster', true]]);
    assert.match(out.images[0].ref, /^asset:img_/);
    assert.match(out.note, /shownMm is the size the page shows each picture at/);
    const shown = out.images[0].shownMm;
    assert.ok(shown.w > 5 && shown.h > 2, `the size the page shows it at, in mm: ${JSON.stringify(shown)}`);
    assert.ok(Math.abs(shown.w / shown.h - 240 / 96) < 0.1, 'in the shape of the picture');
    assert.deepStrictEqual(out.skipped.map((/** @type {any} */ x) => [x.page, x.reason.split(':')[0]]), [[1, 'looks like a signature'], [3, 'a photo, which may show a person']]);
    assert.deepStrictEqual(s.stored.map((x) => [x.mimeType, x.filename, x.owner]), [['image/png', 'quote-p1-1.png', { userId: 'u1', orgId: 'o1', conversationId: 'c1' }]]);
    assert.deepStrictEqual(s.reads, ['users/u1/uploads/quote.pdf']);
    const withPhotos = /** @type {any} */ (await executeExtractFileImages({ includePhotos: true }, s.ctx, s.deps));
    assert.deepStrictEqual(withPhotos.images.map((/** @type {any} */ i) => i.likely), ['logo', 'photo']);
    assert.ok(withPhotos.skipped.every((/** @type {any} */ x) => x.reason.startsWith('looks like a signature')));
});

test('an Office package: pictures in ppt/media with their slide, a signature and an EMF left out', async () => {
    const pkg = await openPackage(await layoutDeck());
    pkg.replaceBytes('ppt/media/chip.png', logoPng());
    pkg.replaceBytes('ppt/media/photo.png', signaturePng());
    pkg.addPart('ppt/media/drawing.emf', Buffer.from('not really an emf'), { contentType: 'image/x-emf' });
    const bytes = await pkg.toBuffer();
    const s = setup(bytes, 'users/u1/uploads/deck.pptx');
    const out = /** @type {any} */ (await executeExtractFileImages({ minPx: 2 }, s.ctx, s.deps));
    const chip = out.images.find((/** @type {any} */ i) => i.page === 2);
    assert.ok(chip, 'the chip picture of slide 2');
    assert.strictEqual(chip.likely, 'logo');
    const reasons = out.skipped.map((/** @type {any} */ x) => x.reason.split(':')[0]);
    assert.ok(reasons.includes('looks like a signature'));
    assert.ok(reasons.includes('an EMF or WMF drawing'));
});

test('refused in an incognito chat and for another person\'s file', async () => {
    const fixture = await quotePdf({ logo: true });
    const s = setup(fixture.bytes, 'users/u2/uploads/quote.pdf');
    assert.ok(typeof (await executeExtractFileImages({}, { ...s.ctx, incognito: true }, s.deps)).error === 'string');
    assert.ok(typeof (await executeExtractFileImages({}, s.ctx, s.deps)).error === 'string');
    assert.deepStrictEqual(s.reads, []);
    assert.deepStrictEqual(s.stored, []);
});
