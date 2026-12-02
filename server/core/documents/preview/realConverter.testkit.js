'use strict';
/**
 * The pieces the opt-in end-to-end tests with the real document converter share
 * (./realConverter*.test.js; OFFICE_TEST_SOFFICE=<a soffice binary>): the converter wrapper
 * (office-render/src/main.mjs) as a local process, a chat kit with fake storage and sign-in behind
 * the real file panel route, the PDF through that route as the panel polls it, a page as pixels,
 * where a fill colour really is around a hit-map box, and a PDF's text layer as lines (pdf.js).
 */
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { officeKit } = require('../../../testUtils/officeToolKit');
const { serve } = require('../../../testUtils/routeHarness');
const { runOoxmlJobInProcess } = require('../ooxml/worker.mts');
const { makeFilePreviewsRouter } = require('../../../routes/filePreviews.mts');
const { warmPreview } = require('./previewSource.mts');
const { createOfficeRenderClient } = require('../officeRender/client.mts');
const { createOfficeRenderService } = require('../officeRender/service.mts');
const { createPreviewCache } = require('../officeRender/cache.mts');
const { createRenderQueue } = require('../officeRender/queue.mts');
const { openPdfDocument } = require('../pdfToImages');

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
async function pdfThroughRoute(h, key, bytes, format = 'pptx') {
    const { api } = h;
    const answers = [];
    const until = Date.now() + 120_000;
    for (;;) {
        const res = await api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=pdf`);
        answers.push(res.status === 202 ? res.body.status : res.status);
        if (res.status !== 202) {
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.headers.get('content-type'), 'application/pdf');
            const cached = await h.renderer.renderOfficeToPdf({ bytes, format, ownerPrefix: `users/${h.kit.userId}/` });
            assert.equal(cached.status, 'ready');
            return { pdf: cached.pdf, answers };
        }
        if (Date.now() > until) throw new Error('the preview did not get ready');
        await new Promise((resolve) => { setTimeout(resolve, Math.min(res.body.retryAfterMs, 100)); });
    }
}


/** A PDF's text layer as pdf.js gives it: per page the lines (items on one baseline, left to right). */
async function textLayer(pdf) {
    const doc = await (await openPdfDocument(Buffer.from(pdf))).promise;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        const items = content.items.filter((i) => typeof i.str === 'string' && i.str.length);
        const lines = [];
        for (const item of items) {
            const y = Math.round(item.transform[5]);
            let line = lines.find((l) => Math.abs(l.y - y) <= 2);
            if (!line) { line = { y, items: [] }; lines.push(line); }
            line.items.push(item);
        }
        lines.sort((a, b) => b.y - a.y);
        const viewport = page.getViewport({ scale: 1 });
        pages.push({
            page: n, width: viewport.width, height: viewport.height,
            lines: lines.map((l) => ({ y: l.y, items: l.items.sort((a, b) => a.transform[4] - b.transform[4]), text: l.items.sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str).join('') })),
        });
    }
    await doc.cleanup?.();
    return pages;
}

/** soffice itself (no wrapper): convert a file to another format in a fresh profile, for a round trip. */
async function sofficeConvert(bytes, from, to) {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'soffice-roundtrip-'));
    try {
        const input = path.join(work, `in.${from}`);
        await fs.writeFile(input, bytes);
        await new Promise((resolve, reject) => execFile(soffice, [`-env:UserInstallation=file://${path.join(work, 'profile')}`, '--headless', '--norestore', '--convert-to', to, '--outdir', path.join(work, 'out'), input],
            { timeout: 120_000 }, (err) => (err ? reject(err) : resolve())));
        return await fs.readFile(path.join(work, 'out', `in.${to}`));
    } finally {
        await fs.rm(work, { recursive: true, force: true });
    }
}

module.exports = {
    soffice, skip, LONG_EDGE, ms, hex, startConverter, rasterOf, alignment, harness, pdfThroughRoute, textLayer, sofficeConvert,
};
