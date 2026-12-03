/**
 * core/documents/preview/previewSource.mts — the renderer seam: the default renderer is the document
 * converter (core/documents/officeRender/service.mts). Without OFFICE_RENDER_URL it answers
 * `unavailable` for every Office format the panel previews, the macro-enabled ones included (the
 * converter takes them under their plain names); a PDF is itself and never reaches it.
 *
 * Run: cd server && node --test core/documents/preview/previewSource.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

delete process.env.OFFICE_RENDER_URL;
const { canRenderOffice, defaultOfficeRenderer, pdfPreviewOf, pdfPreviewWithin, retryAfterMs, warmPreview } = require('./previewSource.mts');

test('the default renderer is the converter: unavailable without OFFICE_RENDER_URL, for every Office format the panel shows', async () => {
    const renderer = defaultOfficeRenderer();
    for (const format of ['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm']) {
        const made = await pdfPreviewOf({ bytes: Buffer.from('PK'), format, ownerPrefix: 'users/u1/' }, renderer);
        assert.deepEqual(made, { status: 'unavailable' }, format);
    }
    const pdf = Buffer.from('%PDF-1.7');
    assert.deepEqual(await pdfPreviewOf({ bytes: pdf, format: 'pdf', ownerPrefix: 'users/u1/' }, renderer), { status: 'ready', pdf });
});

test('the wait before asking again: the renderer\'s estimate when it has one, else by queue position', () => {
    assert.equal(retryAfterMs(2), 3500);
    assert.equal(retryAfterMs(undefined, 1200), 1200);
    assert.equal(retryAfterMs(3, 0), 4500);
    assert.equal(retryAfterMs(undefined, 600_000), 60_000);
});

test('Office pages can be drawn when a converter is configured, or a renderer is brought', () => {
    assert.equal(canRenderOffice(), false);
    process.env.OFFICE_RENDER_URL = 'http://office-render:8400';
    try { assert.equal(canRenderOffice(), true); } finally { delete process.env.OFFICE_RENDER_URL; }
    assert.equal(canRenderOffice({ renderOfficeToPdf: async () => ({ status: 'unavailable' }) }), true);
});

/** A renderer that is on its way `waits` times, then ready; a clock that moves with each sleep. */
function slowRenderer(waits, last = { status: 'ready', pdf: Buffer.from('%PDF') }) {
    let asked = 0;
    const clock = { t: 0 };
    return {
        clock,
        get asked() { return asked; },
        renderer: { renderOfficeToPdf: async () => { asked += 1; return asked <= waits ? { status: asked === 1 ? 'queued' : 'rendering', position: 1, retryAfterMs: 400 } : last; } },
        sleep: async (ms) => { clock.t += ms; },
        now: () => clock.t,
    };
}

test('a caller that needs the PDF now asks again while it is on its way, within its wait', async () => {
    const input = { bytes: Buffer.from('PK'), format: 'docx', ownerPrefix: 'users/u1/' };
    const ready = slowRenderer(2);
    const made = await pdfPreviewWithin(input, ready.renderer, { waitMs: 5000, sleep: ready.sleep, now: ready.now });
    assert.equal(made.status, 'ready');
    assert.equal(ready.asked, 3);
    assert.equal(ready.clock.t, 800, 'the renderer\'s own estimate between asks');
    const slow = slowRenderer(100);
    const late = await pdfPreviewWithin(input, slow.renderer, { waitMs: 1000, sleep: slow.sleep, now: slow.now });
    assert.equal(late.status, 'rendering');
    assert.ok(slow.clock.t >= 1000 && slow.clock.t < 1500);
    const broken = slowRenderer(0, { status: 'failed', retryAfterMs: 120000 });
    assert.equal((await pdfPreviewWithin(input, broken.renderer, { waitMs: 5000, sleep: broken.sleep, now: broken.now })).status, 'failed');
    assert.equal(broken.asked, 1, 'a failure is not asked again');
});

test('a stored version is converted ahead for Word and PowerPoint, not for a workbook (the panel draws its grid)', async () => {
    const asked = [];
    const renderer = { renderOfficeToPdf: async (input) => { asked.push(input.format); return { status: 'rendering' }; } };
    for (const format of ['docx', 'pptm', 'xlsx', 'xlsm', 'pdf']) warmPreview({ bytes: Buffer.from('PK'), format, ownerPrefix: 'users/u1/' }, renderer);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(asked, ['docx', 'pptm']);
});

test('a version converted ahead of need is asked for as background work; the panel and the AI ask as interactive', async () => {
    const asked = [];
    const renderer = { renderOfficeToPdf: async (input) => { asked.push(input.priority ?? 'interactive'); return { status: 'rendering' }; } };
    warmPreview({ bytes: Buffer.from('PK'), format: 'docx', ownerPrefix: 'users/u1/' }, renderer);
    await new Promise((resolve) => setImmediate(resolve));
    await pdfPreviewOf({ bytes: Buffer.from('PK'), format: 'pptx', ownerPrefix: 'users/u1/' }, renderer);
    assert.deepEqual(asked, ['background', 'interactive']);
});

test('a renderer that can wait on the conversion itself is asked once, with the whole wait, instead of being polled', async () => {
    const calls = [];
    const renderer = {
        renderOfficeToPdf: async () => { calls.push('poll'); return { status: 'rendering', retryAfterMs: 500 }; },
        renderOfficeToPdfWithin: async (input, waitMs) => { calls.push(`within ${waitMs} ${input.priority ?? 'interactive'}`); return { status: 'ready', pdf: Buffer.from('%PDF') }; },
    };
    const made = await pdfPreviewWithin({ bytes: Buffer.from('PK'), format: 'docx', ownerPrefix: 'users/u1/' }, renderer, { waitMs: 8000 });
    assert.equal(made.status, 'ready');
    assert.deepEqual(calls, ['within 8000 interactive']);
    const pdf = await pdfPreviewWithin({ bytes: Buffer.from('%PDF'), format: 'pdf', ownerPrefix: 'users/u1/' }, renderer, { waitMs: 8000 });
    assert.equal(pdf.status, 'ready');
    assert.deepEqual(calls, ['within 8000 interactive'], 'a PDF is itself');
});
