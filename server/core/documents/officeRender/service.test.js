'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createOfficeRenderService } = require('./service.mts');
const { createRenderQueue } = require('./queue.mts');
const { OfficeRenderBusyError, OfficeRenderRejectedError, OfficeRenderUnavailableError } = require('./client.mts');

const LIMITS = { concurrency: 2, queueMax: 4, perUserMax: 3, maxInputBytes: 1000, timeoutMs: 1000, ttlDays: 30, failedRetryMs: 60_000 };
const OWNER = 'users/u1/';
const PDF = Buffer.from('%PDF-1.7 preview');
const quiet = { warn() {} };

function fakeClient({ version = 'v1', convert } = {}) {
    const calls = { convert: 0, forget: 0 };
    return {
        calls,
        version: async () => { if (version instanceof Error) throw version; return version; },
        convert: async (input) => { calls.convert += 1; return convert ? convert(input, calls.convert) : { pdf: PDF, version }; },
        forgetVersion: () => { calls.forget += 1; },
    };
}

function memoryCache() {
    const store = new Map();
    return { store, read: async (k) => store.get(k) ?? null, write: async (k, pdf) => { store.set(k, pdf); } };
}

function service({ client = fakeClient(), cache = memoryCache(), storageAvailable = true, limits = LIMITS, now = () => 0, sleep } = {}) {
    const queue = createRenderQueue(limits);
    const svc = createOfficeRenderService({ client, cache, storageAvailable: () => storageAvailable, queue, limits, now, sleep: sleep ?? (async () => {}), log: quiet });
    return { svc, queue, cache, client };
}

const keyOf = (bytes, version = 'v1') => `${OWNER}previews/${crypto.createHash('sha256').update(bytes).digest('hex')}-${version}.pdf`;

test('the first request starts a conversion and answers at once; the next one gets the PDF from the cache', async () => {
    const { svc, queue, cache, client } = service();
    const bytes = Buffer.from('deck bytes');
    const first = await svc.render({ bytes, format: 'pptx', ownerPrefix: OWNER });
    assert.deepEqual(first, { status: 'rendering', position: 0, retryAfterMs: 1000 });
    await queue.settled(keyOf(bytes));
    assert.deepEqual(cache.store.get(keyOf(bytes)), PDF);
    const second = await svc.render({ bytes, format: '.PPTX', ownerPrefix: OWNER });
    assert.deepEqual(second, { status: 'ready', key: keyOf(bytes), pdf: PDF });
    assert.equal(client.calls.convert, 1, 'converted once');
});

test('the same file asked twice while it converts shares one conversion', async () => {
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    const client = fakeClient({ convert: async () => { await gate; return { pdf: PDF, version: 'v1' }; } });
    const { svc, queue } = service({ client });
    const bytes = Buffer.from('same');
    await svc.render({ bytes, format: 'docx', ownerPrefix: OWNER });
    assert.equal((await svc.render({ bytes, format: 'docx', ownerPrefix: OWNER })).status, 'rendering');
    finish();
    await queue.settled(keyOf(bytes));
    assert.equal(client.calls.convert, 1);
});

test('without a converter, without storage, or when the converter does not answer: unavailable', async () => {
    const input = { bytes: Buffer.from('x'), format: 'docx', ownerPrefix: OWNER };
    assert.deepEqual(await service({ client: null }).svc.render(input), { status: 'unavailable' });
    assert.deepEqual(await service({ storageAvailable: false }).svc.render(input), { status: 'unavailable' });
    assert.deepEqual(await service({ client: fakeClient({ version: new OfficeRenderUnavailableError('down') }) }).svc.render(input), { status: 'unavailable' });
});

test('a format without a preview, or a file over the cap, is unsupported; a foreign owner prefix throws', async () => {
    const { svc } = service();
    assert.deepEqual(await svc.render({ bytes: Buffer.from('x'), format: 'pdf', ownerPrefix: OWNER }), { status: 'unsupported', reason: 'format' });
    assert.deepEqual(await svc.render({ bytes: Buffer.alloc(1001), format: 'xlsx', ownerPrefix: OWNER }), { status: 'unsupported', reason: 'too_large' });
    await assert.rejects(svc.render({ bytes: Buffer.from('x'), format: 'docx', ownerPrefix: 'users/../' }));
});

test('a file the converter refuses is not tried again until the retry time has passed', async () => {
    let t = 0;
    const client = fakeClient({ convert: async () => { throw new OfficeRenderRejectedError('conversion_failed'); } });
    const { svc, queue } = service({ client, now: () => t });
    const bytes = Buffer.from('damaged');
    await svc.render({ bytes, format: 'docx', ownerPrefix: OWNER });
    await queue.settled(keyOf(bytes));
    assert.deepEqual(await svc.render({ bytes, format: 'docx', ownerPrefix: OWNER }), { status: 'failed', retryAfterMs: 60_000 });
    assert.equal(client.calls.convert, 1);
    t = 60_001;
    assert.equal((await svc.render({ bytes, format: 'docx', ownerPrefix: OWNER })).status, 'rendering');
});

test('a busy converter is waited out a few times before the job gives up', async () => {
    const waits = [];
    const client = fakeClient({ convert: async (_i, n) => { if (n < 3) throw new OfficeRenderBusyError(9000); return { pdf: PDF, version: 'v1' }; } });
    const { svc, queue, cache } = service({ client, sleep: async (ms) => { waits.push(ms); } });
    const bytes = Buffer.from('busy');
    await svc.render({ bytes, format: 'xlsx', ownerPrefix: OWNER });
    await queue.settled(keyOf(bytes));
    assert.deepEqual(waits, [5000, 5000]);
    assert.ok(cache.store.has(keyOf(bytes)));
});

test('a full queue on this replica answers busy', async () => {
    const gate = new Promise(() => {});
    const client = fakeClient({ convert: () => gate });
    const { svc } = service({ client, limits: { ...LIMITS, concurrency: 1, queueMax: 0, perUserMax: 0 } });
    await svc.render({ bytes: Buffer.from('one'), format: 'docx', ownerPrefix: OWNER });
    assert.deepEqual(await svc.render({ bytes: Buffer.from('two'), format: 'docx', ownerPrefix: OWNER }), { status: 'busy', retryAfterMs: 5000 });
});

test('a PDF made by a newer converter is stored under that version, and the cached version is dropped', async () => {
    const client = fakeClient({ convert: async () => ({ pdf: PDF, version: 'v2' }) });
    const { svc, queue, cache } = service({ client });
    const bytes = Buffer.from('upgrade');
    await svc.render({ bytes, format: 'docx', ownerPrefix: OWNER });
    await queue.settled(keyOf(bytes));
    assert.ok(cache.store.has(keyOf(bytes, 'v2')));
    assert.equal(client.calls.forget, 1);
});
