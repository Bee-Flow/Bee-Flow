/**
 * Browser regression for the real picker, OCR worker, approval and export.
 * Run from agent-hub with server dependencies and Playwright Chromium present:
 * node scripts/check-studio-files.mjs
 *
 * Vite serves a disposable local screen. It has no account, uploads or API.
 * Every input is generated in memory. The browser owns its download directory.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import JSZip from 'jszip';
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib';
import { createServer } from 'vite';

const { chromium } = createRequire(new URL('../../server/package.json', import.meta.url))('playwright');
const root = path.resolve(import.meta.dirname, '..');
const entry = path.join(root, 'studio-file-test-entry.js');
const pageUrl = '/studio-file-test.html';

function screen() {
    const children = [
        { id: 'cmp_pick', type: 'file_dropzone', props: { process: 'review', maxFiles: 125, language: 'nld+eng', terms: { kind: 'static', value: 'ORCHID' } } },
        { id: 'cmp_list', type: 'file_batch_queue', style: { span: 4 } },
        { id: 'cmp_check', type: 'pdf_redaction_editor', style: { span: 8 } },
    ];
    return { schemaVersion: 7, homeScreenId: 'scr_files', screens: [{ id: 'scr_files', sections: [{ id: 'sec_files', children }] }] };
}

function testScreen() {
    return {
        name: 'local-screen-test',
        resolveId(id) { return id === '/studio-file-test-entry.js' ? entry : null; },
        load(id) {
            if (id !== entry) return;
            return [
                "import { createElement as h } from 'react';",
                "import { createRoot } from 'react-dom/client';",
                "import AppRenderer from '@/components/admin/Studio/AppStudio/runtime/AppRenderer';",
                "import SurfaceUi from '@/components/admin/Studio/AppStudio/runtime/SurfaceUi';",
                "import '@/index.css'; import '@/tailwind-utilities.css';",
                'const definition = ' + JSON.stringify(screen()) + ';',
                "createRoot(document.getElementById('mount')).render(h(SurfaceUi, {}, h(AppRenderer, { definition })));",
            ].join('\n');
        },
        configureServer(vite) {
            vite.middlewares.use(pageUrl, (_req, res) => {
                res.setHeader('content-type', 'text/html');
                res.end('<!doctype html><link rel="icon" href="data:,"><div id="mount"></div><script type="module" src="/studio-file-test-entry.js"></script>');
            });
        },
    };
}

async function makeScan(page) {
    return page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1740;
        canvas.height = 1170;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'black';
        ctx.font = 'bold 88px sans-serif';
        ctx.fillText('ORCHID', 120, 269);
        ctx.font = '60px sans-serif';
        ctx.fillText('Public data', 120, 604);
        return canvas.toDataURL();
    });
}

async function makeFile(kind, image) {
    const doc = await PDFDocument.create();
    doc.setAuthor('Hidden author');
    doc.setTitle('Unshared document');
    await doc.attach(Buffer.from('original only'), 'attachment.txt');
    if (kind !== 'scan') {
        const p = doc.addPage([580, 390]);
        p.drawText('PUBLIC DETAILS', { x: 38, y: 310, size: 22 });
        p.drawText('ORCHID', { x: 38, y: 240, size: 20 });
        p.drawText('test@example.org', { x: 38, y: 180, size: 20 });
        p.drawRectangle({ x: 290, y: 31, width: 216, height: 104, color: rgb(0, .35, .55) });
        if (kind === 'rotated') p.setRotation(degrees(90));
        if (kind === 'covered') {
            p.drawText('ALREADY COVERED', { x: 38, y: 121, size: 12 });
            p.drawText('EXISTING PATCH', { x: 38, y: 61, size: 12 });
            for (const [type, y] of [['Redact', 115], ['Square', 55]]) {
                const mark = doc.context.obj({
                    Type: 'Annot', Subtype: type, Rect: [30, y, 250, y + 30],
                    C: [1, 0, 0], IC: [0, 0, 0], F: 4,
                });
                p.node.addAnnot(doc.context.register(mark));
            }
        }
    }
    if (kind === 'scan' || kind === 'mixed') {
        doc.addPage([580, 390]).drawImage(await doc.embedPng(image), { x: 0, y: 0, width: 580, height: 390 });
    }
    return { name: kind + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

/** Check the decoded RGB pixels against the known fixture geometry, independently
 * of the regions the app proposed. Fractions below refer to the displayed page. */
function hasInk(image, left, top, right, bottom) {
    const { width, height, bytes } = image;
    for (let y = Math.floor(top * height); y < Math.ceil(bottom * height); y++) {
        for (let x = Math.floor(left * width); x < Math.ceil(right * width); x++) {
            const offset = (y * width + x) * 3;
            if (bytes[offset] !== 255 || bytes[offset + 1] !== 255 || bytes[offset + 2] !== 255) return true;
        }
    }
    return false;
}

function checkPage(page, kind, drawn) {
    const rotated = kind === 'rotated';
    assert.equal(page.getWidth(), rotated ? 390 : 580);
    assert.equal(page.getHeight(), rotated ? 580 : 390);
    assert.equal(page.node.Annots()?.size() ?? 0, 0);
    const objects = page.node.Resources().lookup(PDFName.of('XObject'));
    assert.equal(objects.keys().length, 1);
    const stream = objects.lookup(objects.keys()[0]);
    const value = key => stream.dict.get(PDFName.of(key));
    assert.equal(value('Subtype').toString(), '/Image');
    const data = { width: value('Width').asNumber(), height: value('Height').asNumber(), bytes: inflateSync(stream.contents) };
    assert.equal(data.bytes.length, data.width * data.height * 3);
    if (kind === 'scan') {
        assert.equal(hasInk(data, .02, .10, .50, .30), false, 'OCR match');
        assert.equal(hasInk(data, .02, .40, .50, .60), true, 'scan outside the mask');
    } else if (rotated) {
        assert.equal(hasInk(data, .40, .02, .70, .45), false, 'rotated text and email');
        assert.equal(hasInk(data, .77, .02, .88, .45), true, 'rotated title');
    } else {
        assert.equal(hasInk(data, .02, .28, .46, .60), false, 'text and email');
        assert.equal(hasInk(data, .02, .1, .50, .25), true, 'public title');
        assert.equal(hasInk(data, .54, .69, .60, .77), !drawn, 'manual mark');
        if (kind === 'covered') assert.equal(hasInk(data, .02, .60, .46, .96), false, 'existing patches');
    }
}

async function checkPdf(bytes, kind, drawn) {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    assert.equal(pdf.getAuthor(), undefined);
    assert.equal(pdf.getTitle(), undefined);
    assert.equal(pdf.catalog.get(PDFName.of('Names')), undefined);
    assert.equal(pdf.getPageCount(), kind === 'mixed' ? 2 : 1);
    checkPage(pdf.getPage(0), kind, drawn);
    if (kind === 'mixed') checkPage(pdf.getPage(1), 'scan', false);
}

async function draw(page) {
    const box = await page.locator('[data-drawing=true]').boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width * .53, box.y + box.height * .67);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .62, box.y + box.height * .80, { steps: 4 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    const slider = page.getByRole('slider');
    await slider.press('ArrowLeft');
    assert.equal(await slider.getAttribute('aria-valuenow'), '48');
}

async function download(page, selector, name) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
    assert.equal(file.suggestedFilename(), name);
    try { return await readFile(await file.path()); }
    finally { await file.delete(); }
}

async function review(page, kinds) {
    const button = name => page.getByRole('button', { name, exact: true });
    const copy = '[data-file-download="copy"]';
    for (const [index, kind] of kinds.entries()) {
        await page.locator('[data-drawing=true]').waitFor();
        if (kind === 'text') await draw(page);
        await button('Approve page').click();
        if (kind === 'mixed') {
            assert.equal(await page.locator(copy).count(), 0);
            await button('Approve page').click();
        }
        await page.locator(copy).waitFor();
        if (kind === 'text') await checkPdf(await download(page, copy, 'document-001.pdf'), kind, true);
        if (index + 1 < kinds.length) await button('Next file').click();
    }
    const archive = await download(page, '[data-file-download="archive"]', 'documents.zip');
    const zip = await JSZip.loadAsync(archive, { checkCRC32: true });
    assert.equal(Object.keys(zip.files).length, kinds.length);
    for (const [index, kind] of kinds.entries()) {
        const entry = zip.file('document-00' + (index + 1) + '.pdf');
        assert.ok(entry);
        await checkPdf(await entry.async('nodebuffer'), kind, index === 0);
    }
    await button('Edit again').click();
    assert.equal(await page.locator(copy).count(), 0);
}

async function bulk(page, sample, broken) {
    await page.reload();
    const files = Array.from({ length: 100 }, (_, i) => ({ ...sample, name: 'sample-' + (i + 1) + '.pdf' }));
    files.splice(31, 0, broken);
    await page.locator('input[data-local-files=picker]').setInputFiles(files);
    await page.getByRole('button', { name: 'Cancel pending' }).click();
    await page.locator('[data-stage=cancelled]').first().waitFor();
    await page.locator('.bfa-file_batch_queue__header').getByRole('button', { name: 'Resume' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-stage=ready]').length === 100, null, { timeout: 150000 });
    assert.equal(await page.locator('[data-stage=failed]').count(), 1);
    const search = page.getByRole('searchbox');
    const rows = page.locator('.bfa-file_batch_queue__item');
    await search.fill('SAMPLE-98');
    await rows.getByRole('button', { name: /sample-98/ }).click();
    assert.equal(await rows.count(), 1);
    await search.clear();
    await page.getByLabel('Filter files').selectOption('failed');
    assert.equal(await rows.count(), 1);
    assert.ok((await rows.innerText()).includes(broken.name));
    await page.getByLabel('Filter files').selectOption('');
    await page.locator('[data-drawing=true]').waitFor();
    await page.getByRole('button', { name: 'Approve page', exact: true }).click();
    await page.getByRole('button', { name: 'Next file', exact: true }).click();
    assert.ok((await rows.locator('button[aria-current=true]').innerText()).includes('sample-99.pdf'));
    await page.getByRole('button', { name: 'Clear queue' }).click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await rows.first().waitFor({ state: 'detached' });
}

async function run(browser, url) {
    const page = await browser.newPage({ viewport: { width: 1376, height: 910 }, locale: 'en-GB' });
    const blocked = [], errors = [];
    await page.route('**/*', route => {
        const req = route.request();
        if (req.method() === 'GET' && req.url().startsWith(url)) return route.continue();
        blocked.push(req.method());
        return route.abort();
    });
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(45000);
    await page.goto(new URL(pageUrl, url).href);
    const kinds = ['text', 'scan', 'mixed', 'rotated', 'covered'];
    const image = await makeScan(page);
    const files = await Promise.all(kinds.map(kind => makeFile(kind, image)));
    files.push({ name: 'broken.pdf', buffer: Buffer.from('broken'), mimeType: 'application/pdf' });
    await page.locator('input[data-local-files=picker]').setInputFiles(files);
    await page.waitForFunction(count => document.querySelectorAll('[data-stage=ready]').length === count, kinds.length, { timeout: 150000 });
    await page.locator('[data-stage=failed]').waitFor();
    await review(page, kinds);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({ width: 1376, height: 910 });
    await bulk(page, files[0], files.at(-1));
    assert.deepEqual(blocked, []);
    assert.deepEqual(errors, []);
}

const server = await createServer({ root, plugins: [testScreen()], logLevel: 'error', server: { host: '127.0.0.1', port: 0, hmr: false, open: false } });
try {
    await server.listen();
    const browser = await chromium.launch();
    try { await run(browser, server.resolvedUrls.local[0]); }
    finally { await browser.close(); }
    console.log('Verified local OCR, a mixed document, rotation, pixel removal, ZIP downloads and a 101-file queue.');
} finally { await server.close(); }
