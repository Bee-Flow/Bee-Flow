'use strict';
/**
 * The file panel end to end with the real document converter (opt-in: OFFICE_TEST_SOFFICE=<a soffice
 * binary>). The converter wrapper (office-render/src/main.mjs) is started as a plain Node process on a
 * free local port and stopped afterwards; storage and sign-in are fakes, everything else is the
 * product's own code:
 *
 *   1. a realistic deck from the product's own presentation builder, and the hand-written layout
 *      fixture (inherited placeholder boxes, a group, a hidden slide, a full-slide picture);
 *   2. office_inspect (layout overview) and office_edit through the chat tools: a text format on two
 *      selected titles, distinct solid fills on chosen shapes, set_background with a generated picture;
 *   3. the new version's hit map and its PDF through GET /api/file-previews (202 while the converter
 *      works, then 200), the conversion started by the edit itself (warmPreview);
 *   4. the PDF has one page per visible slide, each page has the hit map's aspect (±1%), and the
 *      overlay lines up: on the page rasterised with the server's pdf.js renderer, the pixels inside
 *      a filled shape's hit-map box have its colour and those just outside do not (a normal shape, a
 *      shape whose box is inherited from the layout or master, a group member);
 *   5. the selection block for two titles, and the characters of everything the model reads of the
 *      office tools in the turn.
 *
 * Measurements (edge offsets in pixels, timings, sizes) are printed as test diagnostics.
 *
 * Run: cd server && OFFICE_TEST_SOFFICE=/path/to/soffice node --test core/documents/preview/realConverter.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { officeKit } = require('../../../testUtils/officeToolKit');
const { layoutDeck } = require('../../../testUtils/ooxmlPptxFixtures');
const { serve } = require('../../../testUtils/routeHarness');
const { runOoxmlJobInProcess } = require('../ooxml/worker.mts');
const { makeFilePreviewsRouter } = require('../../../routes/filePreviews.mts');
const { warmPreview } = require('./previewSource.mts');
const { createOfficeRenderClient } = require('../officeRender/client.mts');
const { createOfficeRenderService } = require('../officeRender/service.mts');
const { createPreviewCache } = require('../officeRender/cache.mts');
const { createRenderQueue } = require('../officeRender/queue.mts');
const { resolveFileSelection } = require('../../../usecases/ai/directChat/fileSelection.mts');
const { modelCopyOf } = require('../../../usecases/ai/directChat/toolModelCopy.mts');
const { renderPdfPagesToImages } = require('../pdfToImages');

const soffice = process.env.OFFICE_TEST_SOFFICE || '';
const skip = soffice ? false : 'set OFFICE_TEST_SOFFICE to a soffice binary to run';
const WRAPPER = path.join(__dirname, '..', '..', '..', '..', 'office-render', 'src', 'main.mjs');
const LONG_EDGE = 1600;
/** Per channel: anti-aliasing at an edge is not the fill, the inside is. */
const TOLERANCE = 24;

const ms = (from) => Math.round(performance.now() - from);

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.on('error', reject);
        srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    });
}

/** The wrapper as a background process; resolves with a client once /health answers. */
async function startConverter(t) {
    const port = await freePort();
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'office-render-e2e-'));
    const child = spawn(process.execPath, [WRAPPER], {
        env: { PATH: process.env.PATH, HOME: process.env.HOME, OFFICE_RENDER_SOFFICE: soffice, OFFICE_RENDER_PORT: String(port), OFFICE_RENDER_WORK_DIR: work, OFFICE_RENDER_PROFILE_TEMPLATE: path.join(work, 'no-template'), OFFICE_RENDER_NICE: '0' },
        stdio: ['ignore', 'ignore', 'inherit'],
    });
    t.after(async () => {
        child.kill('SIGTERM');
        await new Promise((resolve) => (child.exitCode !== null ? resolve() : child.once('exit', resolve)));
        await fs.rm(work, { recursive: true, force: true });
    });
    const client = createOfficeRenderClient({ endpoint: { url: `http://127.0.0.1:${port}`, apiKey: '' }, timeoutMs: 120_000 });
    const until = Date.now() + 60_000;
    for (;;) {
        try {
            return { client, version: await client.version() };
        } catch (err) {
            if (Date.now() > until || child.exitCode !== null) throw err;
            await new Promise((resolve) => { setTimeout(resolve, 200); });
        }
    }
}

/** A deck as the product's own builder makes it: a cover, statistics, two columns, a timeline, a quote. */
async function builderDeck() {
    const { normalizeDeck } = require('../deckModel');
    const { buildPresentation } = require('../office/officegen');
    const markdown = [
        '# Kwartaalrapport Q3', '', '## Waar we staan', '- Omzet groeide 12%', '- Twee nieuwe klanten', '  - Een in de zorg', '- Team uitgebreid naar 14', '',
        '## Cijfers', '```stats', '€ 1,2M | Omzet | +12%', '87% | Tevredenheid | +4', '14 | Medewerkers | +3', '```', '',
        '## Aanpak', '### Plan', '- Doelen per team', '- Elke maand bijsturen', '### Uitvoering', '- Korte sprints', '- Demo na elke sprint', '',
        '## Stappen', '<!-- layout: timeline -->', '- Oriëntatie', '- Pilot', '- Uitrol', '- Evaluatie', '',
        '## Klantverhaal', '> Sinds de overstap besparen we twee uur per dag.', '', '## Vragen?', 'Dank voor je aandacht.',
    ].join('\n');
    return (await buildPresentation({ deck: normalizeDeck({ title: 'Kwartaalrapport Q3', markdown }) })).buffer;
}

const hex = (c) => [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));

/** A page as RGBA pixels. */
async function rasterOf(base64) {
    const { data, info } = await sharp(Buffer.from(base64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => { const i = (y * info.width + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    return { width: info.width, height: info.height, at };
}

/**
 * Where the fill colour really is around a hit-map box: its pixel extent near the box, and how much of
 * the box (inset 3 px) and of a ring 3-6 px outside it has the colour.
 */
function alignment(page, box, color) {
    const want = hex(color);
    const is = (x, y) => page.at(x, y).every((v, i) => Math.abs(v - want[i]) <= TOLERANCE);
    const [bx, by, bw, bh] = [box[0] * page.width, box[1] * page.height, box[2] * page.width, box[3] * page.height];
    const pad = 0.03 * page.width;
    const x0 = Math.max(0, Math.floor(bx - pad)); const x1 = Math.min(page.width - 1, Math.ceil(bx + bw + pad));
    const y0 = Math.max(0, Math.floor(by - pad)); const y1 = Math.min(page.height - 1, Math.ceil(by + bh + pad));
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    let inside = 0; let insideHit = 0; let ring = 0; let ringHit = 0;
    for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
            const hit = is(x, y);
            if (hit) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
            const dx = Math.max(bx - x, x - (bx + bw)); const dy = Math.max(by - y, y - (by + bh));
            const out = Math.max(dx, dy);
            if (out <= -3) { inside += 1; if (hit) insideHit += 1; } else if (out >= 3 && out <= 6) { ring += 1; if (hit) ringHit += 1; }
        }
    }
    const round = (v) => Math.round(v * 10) / 10;
    return {
        offsets: { left: round(minX - bx), top: round(minY - by), right: round(maxX + 1 - (bx + bw)), bottom: round(maxY + 1 - (by + bh)) },
        inside: insideHit / Math.max(1, inside), outside: ringHit / Math.max(1, ring),
    };
}

/** A generated background picture: a dark diagonal gradient, 1600×900. */
async function backgroundPicture() {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0B1220"/><stop offset="1" stop-color="#1E3A5F"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/></svg>';
    return sharp(Buffer.from(svg)).png().toBuffer();
}

/** The chat side with fakes for storage and sign-in, the real converter behind the file panel's route. */
async function harness(t, client) {
    const kit = officeKit();
    const picture = await backgroundPicture();
    kit.deps.images = { ...kit.deps.images, resolve: async (ref) => {
        if (ref !== 'asset:img_e2e') throw new Error(`unexpected image ${ref}`);
        return { bytes: picture, filename: 'gradient.png', mimeType: 'image/png' };
    } };
    const { prepareOfficeImage } = require('../../../integrations/officeFileImages.mts');
    const { officeFormatLimits } = require('../ooxml/limits.mts');
    kit.deps.images.prepare = prepareOfficeImage;
    kit.deps.images.limits = officeFormatLimits;
    const service = createOfficeRenderService({
        client, cache: createPreviewCache(kit.storage), storageAvailable: () => true,
        queue: createRenderQueue({ concurrency: 2, queueMax: 20, perUserMax: 3 }),
        limits: { concurrency: 2, queueMax: 20, perUserMax: 3, maxInputBytes: 50 * 1024 * 1024, timeoutMs: 120_000, ttlDays: 30, failedRetryMs: 120_000 },
        log: { warn: (...a) => t.diagnostic(`converter warning: ${a.join(' ')}`) },
    });
    const renderer = { renderOfficeToPdf: (input) => service.render(input) };
    kit.deps.warmPreview = (input) => warmPreview(input, renderer, (err) => t.diagnostic(`warm-up failed: ${err.message}`));
    const router = makeFilePreviewsRouter({
        requireAuth: (req, res, next) => next(), storage: kit.storage, renderer,
        runJob: (request) => runOoxmlJobInProcess(request), limits: { maxFileBytes: 0, maxVersions: 20 },
        conversations: () => ({ readMessages: async () => null, appendRow: async () => {} }),
    });
    const api = serve('/api/file-previews', router, { user: { id: kit.userId, organizationId: 'org1', role: 'user' } });
    t.after(() => api.close());
    return { kit, api, renderer, client };
}

/**
 * The PDF of a stored version through the route, polled while it answers 202 as the panel does; its
 * bytes then from the renderer's cache (the harness reads answers as text).
 */
async function pdfThroughRoute(h, key, bytes) {
    const { api } = h;
    const answers = [];
    const until = Date.now() + 120_000;
    for (;;) {
        const res = await api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=pdf`);
        answers.push(res.status === 202 ? res.body.status : res.status);
        if (res.status !== 202) {
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.headers.get('content-type'), 'application/pdf');
            const cached = await h.renderer.renderOfficeToPdf({ bytes, format: 'pptx', ownerPrefix: `users/${h.kit.userId}/` });
            assert.equal(cached.status, 'ready');
            return { pdf: cached.pdf, answers };
        }
        if (Date.now() > until) throw new Error('the preview did not get ready');
        await new Promise((resolve) => { setTimeout(resolve, Math.min(res.body.retryAfterMs, 100)); });
    }
}

/** One deck through the whole chain; `edit` picks the operations from the hit map of version 1. */
async function runDeck(t, h, { name, bytes, edit, fills, titles }) {
    const report = {};
    const upload = h.kit.upload(name, bytes);
    const turn = { ...h.kit.turn([{ role: 'user', attachments: [upload] }]), conversationId: 'conv-e2e' };
    const overview = await h.kit.inspect(turn, { file: { name }, view: 'layout' });
    assert.equal(overview.error, undefined, overview.error);
    const operations = edit(overview.text);
    const edited = await h.kit.edit(turn, { file: { name }, operations });
    assert.equal(edited.error, undefined, edited.error);
    const modelChars = [overview, edited].map((r) => modelCopyOf(r, true).length);
    report.modelChars = { inspect: modelChars[0], edit: modelChars[1], total: modelChars[0] + modelChars[1] };

    const v2 = h.kit.bytesOf(edited.file);
    const key = edited.file.officeOf.storageKey;
    let from = performance.now();
    const map = (await h.api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=map`)).body;
    report.hitMapMs = ms(from);
    from = performance.now();
    const { pdf, answers } = await pdfThroughRoute(h, key, v2);
    report.conversionMs = ms(from);
    report.routeAnswers = answers.join(' → ');
    from = performance.now();
    await h.client.convert({ bytes: v2, format: 'pptx' });
    report.directConversionMs = ms(from);
    from = performance.now();
    const first = await renderPdfPagesToImages(pdf, { maxPages: 1, targetLongEdge: LONG_EDGE });
    report.firstRasterMs = ms(from);
    assert.ok(first, '@napi-rs/canvas is needed to rasterise');

    const visible = map.pages.filter((p) => p.page !== null);
    const all = await renderPdfPagesToImages(pdf, { maxPages: 50, targetLongEdge: LONG_EDGE });
    assert.equal(all.totalPages, visible.length, 'one PDF page per visible slide');
    const pages = await Promise.all(all.images.map((img) => rasterOf(img.base64)));
    for (const p of visible) {
        const page = pages[p.page - 1];
        assert.ok(Math.abs(page.width / page.height / p.aspect - 1) <= 0.01, `page ${p.page}: ${page.width}×${page.height} against aspect ${p.aspect}`);
    }
    report.pages = `${all.totalPages} pages for ${map.pages.length} slides (${map.pages.length - visible.length} hidden), ${pages[0].width}×${pages[0].height} px`;
    report.shapes = {};
    for (const [ref, { color, what }] of Object.entries(fills)) {
        const hitPage = map.pages.find((p) => p.objects.some((o) => o.ref === ref));
        const object = hitPage.objects.find((o) => o.ref === ref);
        const found = alignment(pages[hitPage.page - 1], object.box, color);
        report.shapes[ref] = { what, ...found.offsets, inside: Math.round(found.inside * 100), outside: Math.round(found.outside * 100) };
        for (const [edge, offset] of Object.entries(found.offsets)) assert.ok(Math.abs(offset) <= 2, `${ref} (${what}) ${edge} edge is ${offset} px off`);
        assert.ok(found.inside >= 0.6, `${ref}: only ${Math.round(found.inside * 100)}% of its box has its fill`);
        assert.ok(found.outside <= 0.02, `${ref}: ${Math.round(found.outside * 100)}% of the ring outside has its fill`);
    }

    let described = '';
    const selection = await resolveFileSelection({ name, version: 2, items: titles }, { chatFiles: h.kit.nextTurn(turn).chatFiles, userId: h.kit.userId }, {
        readBytes: async () => v2,
        describe: async (buffer, refs, file) => {
            const { result } = await runOoxmlJobInProcess({ handler: 'pptx.selection', buffer, args: { refs, file } });
            described = result.text;
            return result;
        },
        scan: async (text) => ({ text }),
    });
    // The block of the selected objects; the volatile prompt adds a fixed instruction above it.
    report.selection = { block: described.length, withInstruction: selection.block.length };
    assert.ok(described.length < 800, `the selection block is ${described.length} characters:\n${described}`);
    assert.ok(selection.block.endsWith(described));
    return report;
}

test('the file panel with the real converter: page per visible slide, aspect, and the overlay on the pixels', { skip, timeout: 600_000 }, async (t) => {
    const started = await startConverter(t);
    t.diagnostic(`converter ${started.version}`);
    const h = await harness(t, started.client);

    const fixture = await runDeck(t, h, {
        name: 'Historie.pptx', bytes: await layoutDeck(), titles: ['s1/2', 's2/2'],
        fills: {
            's4/5': { color: '#FF8C00', what: 'normal shape' },
            's1/2': { color: '#FF00FF', what: 'placeholder, box from the layout' },
            's1/3': { color: '#00B4FF', what: 'placeholder, box from the master' },
            's2/6': { color: '#32CD32', what: 'group member' },
        },
        edit: (overview) => {
            assert.ok(overview.startsWith('deck 4 slides (1 hidden)'), overview);
            return [
                { op: 'format_text', refs: ['s1/2', 's2/2'], color: '#FFFFFF', bold: true },
                { op: 'set_fill_line', refs: ['s1/2'], fill: '#FF00FF', line: 'none' },
                { op: 'set_fill_line', refs: ['s1/3'], fill: '#00B4FF', line: 'none' },
                { op: 'set_fill_line', refs: ['s2/6'], fill: '#32CD32', line: 'none' },
                { op: 'set_fill_line', refs: ['s4/5'], fill: '#FF8C00', line: 'none' },
                { op: 'set_background', slides: '1-2', image: 'asset:img_e2e' },
            ];
        },
    });
    t.diagnostic(`layout fixture: ${JSON.stringify(fixture)}`);

    const builder = await runDeck(t, h, {
        name: 'Kwartaalrapport.pptx', bytes: await builderDeck(), titles: ['s2/2', 's3/2'],
        fills: {
            's2/3': { color: '#FF00FF', what: 'builder text box' },
            's4/3': { color: '#00B4FF', what: 'builder card' },
        },
        edit: (overview) => {
            assert.ok(overview.includes('themeCoverage 0%'), overview);
            return [
                { op: 'format_text', refs: ['s2/2', 's3/2'], color: 'accent2', bold: true },
                { op: 'set_fill_line', refs: ['s2/3'], fill: '#FF00FF', line: 'none' },
                { op: 'set_fill_line', refs: ['s4/3'], fill: '#00B4FF', line: 'none' },
                { op: 'set_background', slides: '5', image: 'asset:img_e2e' },
            ];
        },
    });
    t.diagnostic(`builder deck: ${JSON.stringify(builder)}`);
});
