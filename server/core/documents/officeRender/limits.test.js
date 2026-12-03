'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officePreviewFormat, officePreviewLimits, officeRenderEndpoint } = require('./limits.mts');
const { officePreviewConfigured } = require('./service.mts');

const NAMES = ['OFFICE_PREVIEW_CONCURRENCY', 'OFFICE_PREVIEW_QUEUE_MAX', 'OFFICE_PREVIEW_PER_USER_MAX', 'OFFICE_PREVIEW_TTL_DAYS', 'OFFICE_RENDER_URL'];

function withEnv(t, values) {
    const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
    t.after(() => { for (const [n, v] of Object.entries(saved)) { if (v === undefined) delete process.env[n]; else process.env[n] = v; } });
    for (const n of NAMES) delete process.env[n];
    Object.assign(process.env, values);
}

test('the defaults, and the operator\'s values where they are whole numbers in range', (t) => {
    withEnv(t, {});
    assert.deepEqual(officePreviewLimits(), {
        concurrency: 0, queueMax: 20, perUserMax: 3, maxInputBytes: 50 * 1024 * 1024, timeoutMs: 120_000, ttlDays: 30, failedRetryMs: 120_000,
    });
    withEnv(t, { OFFICE_PREVIEW_CONCURRENCY: '4', OFFICE_PREVIEW_QUEUE_MAX: '0', OFFICE_PREVIEW_PER_USER_MAX: '0', OFFICE_PREVIEW_TTL_DAYS: '0' });
    const l = officePreviewLimits();
    assert.deepEqual([l.concurrency, l.queueMax, l.perUserMax, l.ttlDays], [4, 0, 0, 0]);
});

test('no URL means no converter; a URL loses its trailing slashes', (t) => {
    withEnv(t, {});
    assert.equal(officeRenderEndpoint(), null);
    assert.equal(officePreviewConfigured(), false);
    assert.deepEqual(officeRenderEndpoint({ OFFICE_RENDER_URL: ' http://office-render:8400// ', OFFICE_RENDER_API_KEY: 'k' }), { url: 'http://office-render:8400', apiKey: 'k' });
    withEnv(t, { OFFICE_RENDER_URL: 'http://office-render:8400' });
    assert.equal(officePreviewConfigured(), true);
});

test('formats with a preview: Word, Excel, PowerPoint and their older and open variants', () => {
    assert.equal(officePreviewFormat('.DOCX'), 'docx');
    for (const f of ['doc', 'odt', 'rtf', 'xls', 'ods', 'ppt', 'odp', 'xlsx', 'pptx']) assert.equal(officePreviewFormat(f), f);
    for (const bad of ['pdf', 'docm', '', null, 'constructor']) assert.equal(officePreviewFormat(bad), '');
});

test('the replica\'s slots: the operator\'s number, else the converter\'s own, else two', () => {
    const { previewSlots } = require('./limits.mts');
    assert.equal(previewSlots(4, () => 3), 4);
    assert.equal(previewSlots(0, () => 3), 3);
    assert.equal(previewSlots(0, () => null), 2);
    assert.equal(previewSlots(0, () => 99), 16, 'never more than sixteen from the converter');
});
