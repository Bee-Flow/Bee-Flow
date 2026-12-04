// @typecheck
/**
 * view_file_pages (./viewFilePagesTool.mts): which files it opens (only the caller's own), when it is
 * offered, the caps, the trust row, and the pictures it adds to the turn. The page jobs run on this
 * thread; the detector is a stub that finds the fixture's values.
 *
 * Run: cd server && node --test core/tools/viewFilePagesTool.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { Readable } = require('node:stream');
const { executeViewFilePages, filePictureTools, SAY_ONCE, VIEW_FILE_PAGES_DESCRIPTION } = require('./viewFilePagesTool.mts');
const { runPagePicturesJob } = require('../documents/pagePictures/job.mts');
const { NO_OFFICE_RENDERER } = require('../documents/pagePictures/fileSource.mts');
const { quotePdf, stubDetector, stubTokeniser } = require('../../testUtils/pagePictureFixtures.mts');

const OWN = 'users/u1/uploads/quote.pdf';
const pdfFile = (key = OWN, name = 'Quote.pdf') => ({ name, kind: /** @type {const} */ ('pdf'), state: /** @type {const} */ ('readable'), storageKey: key, format: 'pdf' });
const LIMITS = { perCall: 4, perTurn: 6, longEdge: 512, textLongEdge: 512, regionMaxScale: 6, maxPixels: 4_000_000, timeoutMs: 0, maxFileBytes: 50_000_000, imagesPerCall: 20, renderWaitMs: 30_000 };

/** @param {Buffer} bytes @param {Record<string, unknown>} [over] */
function setup(bytes, over = {}) {
    /** @type {string[]} */
    const reads = [];
    /** @type {any[]} */
    const pictures = [];
    /** @type {any[]} */
    const events = [];
    let maskAsked = 0;
    const deps = /** @type {any} */ ({
        storage: { isAvailable: () => true, streamFile: async (/** @type {string} */ key) => { reads.push(key); return { stream: Readable.from([bytes]), contentLength: bytes.length }; } },
        renderer: { renderOfficeToPdf: async () => ({ status: 'unavailable' }) },
        limits: LIMITS,
        runJob: (/** @type {string} */ h, /** @type {Buffer} */ b, /** @type {any} */ a) => runPagePicturesJob(h, b, a, { timeoutMs: 0 }),
        maskDeps: async () => {
            maskAsked += 1;
            /** @type {Record<string, string>} */
            const map = {};
            return { tokenMap: map, detect: stubDetector([{ text: 'Jan Jansen', category: 'person' }, { text: 'NL91 ABNA 0417 1643 00', category: 'iban' }, { text: 'jan.jansen@example.com', category: 'email' }]), tokenise: stubTokeniser(map) };
        },
        ...over,
    });
    const ctx = /** @type {any} */ ({
        userId: 'u1', conversationId: 'c1', chatFiles: [pdfFile()], officeFiles: null, orgShield: { enabled: true },
        onViewImage: (/** @type {any} */ part, /** @type {string} */ name, /** @type {any} */ meta) => pictures.push({ part, name, meta }),
        send: (/** @type {string} */ event, /** @type {any} */ data) => events.push({ event, data }),
    });
    return { deps, ctx, reads, pictures, events, maskAsked: () => maskAsked };
}

test('offered with vision for a PDF, for an Office file only while a renderer can draw it', () => {
    const names = (/** @type {any[]} */ tools) => tools.map((t) => t.function.name);
    const pdf = [pdfFile()];
    assert.deepStrictEqual(names(filePictureTools(pdf, 'u1', { vision: true })), ['view_file_pages', 'extract_file_images']);
    assert.deepStrictEqual(names(filePictureTools(pdf, 'u1', { vision: false })), ['extract_file_images']);
    const deck = [{ name: 'Deck.pptx', kind: /** @type {const} */ ('presentation'), state: /** @type {const} */ ('readable'), storageKey: 'users/u1/uploads/deck.pptx', format: 'pptx' }];
    assert.deepStrictEqual(names(filePictureTools(deck, 'u1', { vision: true, officeRenders: false })), ['extract_file_images']);
    assert.deepStrictEqual(names(filePictureTools(deck, 'u1', { vision: true, officeRenders: true })), ['view_file_pages', 'extract_file_images']);
    assert.deepStrictEqual(names(filePictureTools([], 'u1', { vision: true, attachments: [{ name: 'Scan.PDF' }] })), ['view_file_pages', 'extract_file_images']);
    assert.deepStrictEqual(names(filePictureTools([pdfFile('users/u2/uploads/quote.pdf')], 'u1', { vision: true })), [], 'another person\'s file offers nothing');
    assert.ok(VIEW_FILE_PAGES_DESCRIPTION.length < 900, `${VIEW_FILE_PAGES_DESCRIPTION.length} characters`);
});

test('pages with covers go on the turn, with a trust row; the model reads only what was shown', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    const out = await executeViewFilePages({ pages: '1-2' }, s.ctx, s.deps);
    assert.deepStrictEqual(out, {
        seen: 'You are looking at pages 1–2 of "Quote.pdf" (version 1, 2 pages): each picture is labelled "Quote.pdf page 1 (version 1)" and so on. Say what you see.',
        name: 'Quote.pdf', totalPages: 2, shown: [{ page: 1, covered: 3 }, { page: 2, covered: 0 }],
    });
    assert.equal(Object.keys(out)[0], 'seen', 'what the model looks at comes first');
    assert.deepStrictEqual(s.pictures.map((p) => p.name), ['Quote.pdf page 1 (version 1)', 'Quote.pdf page 2 (version 1)']);
    assert.deepStrictEqual(s.pictures[0].meta, { file: { name: 'Quote.pdf', storageKey: OWN } }, 'each picture says which stored version it shows');
    assert.ok(String(s.pictures[0].part.image_url.url).startsWith('data:image/png;base64,'));
    assert.deepStrictEqual(s.events.map((e) => [e.event, e.data.rows[0].reason, e.data.rows[0].count, e.data.rows[0].pagesShown]), [['file_pictures', 'pages_covered', 3, [1, 2]]]);
    assert.deepStrictEqual(s.reads, [OWN]);
});

test('with the shield off the pages go as they are, without a trust row and without a detector', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    s.ctx.orgShield = { enabled: false };
    const out = await executeViewFilePages({ pages: '1' }, s.ctx, s.deps);
    assert.deepStrictEqual(out.shown, [{ page: 1, covered: 0 }]);
    assert.strictEqual(s.maskAsked(), 0);
    assert.deepStrictEqual(s.events, []);
});

test('only files under the caller\'s own prefix are opened', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    s.ctx.chatFiles = [pdfFile('users/u2/uploads/quote.pdf')];
    const out = await executeViewFilePages({ pages: '1' }, s.ctx, s.deps);
    assert.ok(typeof out.error === 'string');
    assert.deepStrictEqual(s.reads, []);
    assert.deepStrictEqual(s.pictures, []);
});

test('caps: pages per call, pictures per answer, pages required, a model without vision', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes, { limits: { ...LIMITS, perCall: 1, perTurn: 2 } });
    const first = await executeViewFilePages({ pages: '1-2' }, s.ctx, s.deps);
    assert.deepStrictEqual(first.shown, [{ page: 1, covered: 3 }]);
    assert.deepStrictEqual(/** @type {any[]} */ (first.notShown).map((n) => n.page), [2]);
    await executeViewFilePages({ pages: '2' }, s.ctx, s.deps);
    const third = await executeViewFilePages({ pages: '1' }, s.ctx, s.deps);
    assert.deepStrictEqual(third.shown, []);
    assert.match(String(/** @type {any[]} */ (third.notShown)[0].reason), /used up/);
    assert.strictEqual(third.say, SAY_ONCE, 'no picture at all: the answer says so once');
    assert.strictEqual(first.say, undefined);
    assert.strictEqual(s.pictures.length, 2);
    assert.ok(typeof (await executeViewFilePages({}, s.ctx, s.deps)).error === 'string');
    assert.ok(typeof (await executeViewFilePages({ pages: '1', region: { page: 1, x: 0.5, y: 0, w: 0.8, h: 1 } }, s.ctx, s.deps)).error === 'string');
    assert.ok(typeof (await executeViewFilePages({ pages: '1' }, { ...s.ctx, onViewImage: null }, s.deps)).error === 'string');
});

test('an Office file: refused while no renderer is connected, drawn from the renderer\'s PDF when one is', async () => {
    const fixture = await quotePdf();
    const deckKey = 'users/u1/uploads/deck.docx';
    const s = setup(fixture.bytes);
    s.ctx.chatFiles = [{ name: 'Offer.docx', kind: 'document', state: 'readable', storageKey: deckKey, format: 'docx' }];
    assert.deepStrictEqual(await executeViewFilePages({ pages: '1' }, s.ctx, s.deps), { error: `${NO_OFFICE_RENDERER} ${SAY_ONCE}` });
    /** @type {any[]} */
    const asked = [];
    s.deps.renderer = { renderOfficeToPdf: async (/** @type {any} */ input) => { asked.push(input.ownerPrefix); return { status: 'ready', pdf: fixture.bytes }; } };
    const out = await executeViewFilePages({ pages: '1' }, s.ctx, s.deps);
    assert.deepStrictEqual(out.shown, [{ page: 1, covered: 3 }]);
    assert.deepStrictEqual(asked, ['users/u1/']);
});

/** A clock that only moves when the call sleeps. */
function fakeWait(maxMs = 30_000) {
    let t = 0;
    /** @type {number[]} */
    const slept = [];
    return { slept, wait: { maxMs, now: () => t, sleep: async (/** @type {number} */ ms) => { slept.push(ms); t += ms; } } };
}

test('an Office file whose PDF is still being made: asked again until it is there; a file the converter cannot read is said', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    s.ctx.chatFiles = [{ name: 'Offer.docx', kind: 'document', state: 'readable', storageKey: 'users/u1/uploads/deck.docx', format: 'docx' }];
    let asked = 0;
    s.deps.renderer = { renderOfficeToPdf: async () => { asked += 1; return asked < 3 ? { status: 'rendering', retryAfterMs: 150 } : { status: 'ready', pdf: fixture.bytes }; } };
    s.deps.wait = fakeWait(5000).wait;
    const out = await executeViewFilePages({ pages: '1' }, s.ctx, s.deps);
    assert.deepStrictEqual(out.shown, [{ page: 1, covered: 3 }]);
    assert.strictEqual(asked, 3);
    s.deps.renderer = { renderOfficeToPdf: async () => ({ status: 'failed', retryAfterMs: 1000 }) };
    assert.match(String((await executeViewFilePages({ pages: '1' }, s.ctx, s.deps)).error), /could not draw the pages/);
});


test('a version made a moment ago: the converter first answers "rendering", the call waits and shows the pages (G4)', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    s.ctx.orgShield = null;
    s.ctx.chatFiles = [{ name: 'Brief.docx', kind: 'document', state: 'readable', storageKey: 'users/u1/documents/v3_Brief.docx', format: 'docx', version: 3 }];
    const answers = [{ status: 'rendering', position: 0, retryAfterMs: 1500 }, { status: 'queued', position: 0, retryAfterMs: 1500 }, { status: 'ready', pdf: fixture.bytes }];
    s.deps.renderer = { renderOfficeToPdf: async () => answers.shift() };
    const clock = fakeWait();
    s.deps.wait = clock.wait;
    const out = /** @type {any} */ (await executeViewFilePages({ pages: '1-2' }, s.ctx, s.deps));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.seen, 'You are looking at pages 1–2 of "Brief.docx" (version 3, 2 pages): each picture is labelled "Brief.docx page 1 (version 3)" and so on. Say what you see.');
    assert.equal(s.pictures.length, 2, 'the pictures reach the turn');
    assert.deepStrictEqual(clock.slept, [1000, 1000], 'asked again after at most a second each time');
});

test('a converter that never finishes in time: a refusal that names what to use instead, never "ask the person to check"', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    s.ctx.chatFiles = [{ name: 'Brief.docx', kind: 'document', state: 'readable', storageKey: 'users/u1/documents/v3_Brief.docx', format: 'docx', version: 3 }];
    s.deps.renderer = { renderOfficeToPdf: async () => ({ status: 'rendering', retryAfterMs: 2000 }) };
    s.deps.wait = fakeWait(5000).wait;
    const out = /** @type {any} */ (await executeViewFilePages({ pages: '1' }, s.ctx, s.deps));
    assert.match(out.error, /were not drawn in time\. Use office_inspect \(view "layout"\)/);
    assert.ok(out.error.endsWith(SAY_ONCE), 'says once that it could not look, and never hands the check to the person');
    assert.doesNotMatch(out.error.slice(0, -SAY_ONCE.length), /person|check/i);
    s.deps.renderer = { renderOfficeToPdf: async () => ({ status: 'failed', retryAfterMs: 120000 }) };
    assert.match(/** @type {any} */ (await executeViewFilePages({ pages: '1' }, s.ctx, s.deps)).error, /could not draw the pages/);
});

test('a PDF made twice in one turn (same name and number, new bytes): the look shows the second one', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    s.ctx.orgShield = null;
    const { createOfficeTurnFiles } = require('../documents/officeFileVersions.mts');
    const made = (/** @type {string} */ key) => ({ name: 'Offer (new layout).pdf', kind: /** @type {const} */ ('pdf'), state: /** @type {const} */ ('readable'), storageKey: key, format: 'pdf', version: 2 });
    s.ctx.chatFiles = [pdfFile()];
    s.ctx.officeFiles = createOfficeTurnFiles(() => []);
    s.ctx.officeFiles.versions.push(made('users/u1/documents/first.pdf'), made('users/u1/documents/second.pdf'));
    const out = await executeViewFilePages({ file: { name: 'Offer (new layout).pdf' }, pages: '1' }, s.ctx, s.deps);
    assert.equal(out.error, undefined, String(out.error));
    assert.deepStrictEqual(s.reads, ['users/u1/documents/second.pdf']);
    assert.deepStrictEqual(s.pictures[0].meta, { file: { name: 'Offer (new layout).pdf', storageKey: 'users/u1/documents/second.pdf' } });
});

test('a failure reads in the person\'s language in its first sentence; what the model is told stays behind it', async () => {
    const fixture = await quotePdf();
    const s = setup(fixture.bytes);
    s.ctx.chatFiles = [{ name: 'Offer.docx', kind: 'document', state: 'readable', storageKey: 'users/u1/uploads/offer.docx', format: 'docx' }];
    s.deps.personWords = { locale: async () => 'nl-NL', getStrings: async () => ({ 'file_pages.no_renderer': 'Pagina\'s van Word-, Excel- en PowerPoint-bestanden kunnen op deze server niet worden getekend.' }) };
    const out = /** @type {any} */ (await executeViewFilePages({ pages: '1' }, s.ctx, s.deps));
    assert.ok(out.error.startsWith('Pagina\'s van Word-, Excel- en PowerPoint-bestanden kunnen op deze server niet worden getekend. Use office_inspect'), out.error);
    assert.ok(out.error.endsWith(SAY_ONCE));
    s.deps.personWords = { locale: async () => 'en', getStrings: async () => ({}) };
    assert.deepStrictEqual(await executeViewFilePages({ pages: '1' }, s.ctx, s.deps), { error: `${NO_OFFICE_RENDERER} ${SAY_ONCE}` });
});
