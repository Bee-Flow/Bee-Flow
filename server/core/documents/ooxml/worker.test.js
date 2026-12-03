'use strict';
/**
 * core/documents/ooxml/worker.mts: inspect and edit jobs on a package, in process (with an
 * injected handler table) and through the real document parse worker pool (the probe job),
 * with the deadline and the error mapping.
 *
 * Run: cd server && node --test core/documents/ooxml/worker.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const worker = require('./worker.mts');
const pool = require('../documentParsePool');
const x = require('./xmlSpans.mts');
const { exceljsXlsx } = require('../../../testUtils/ooxmlFixtures');
const { assertPackageDiff } = require('../../../testUtils/ooxmlPackageDiff');

test.after(() => pool.closeDocumentParsePool());

/** A handler table for tests: one read job, one edit job. */
const TABLE = Object.freeze({
    'test.read': async () => ({ run: (pkg) => ({ result: { relationships: pkg.relationships('xl/workbook.xml').length } }) }),
    'test.title': async () => ({
        run: (pkg, args) => {
            const doc = pkg.readXml('docProps/core.xml');
            const title = x.firstChild(doc.root, 'title');
            const splice = title ? x.setText(doc.source, title, args.title) : x.insertChild(doc.source, doc.root, `<dc:title>${x.escapeText(args.title)}</dc:title>`);
            pkg.spliceText('docProps/core.xml', [splice]);
            return { result: { splice: { start: splice.start, end: splice.end } }, changed: true };
        },
    }),
});

test('in process: a read job returns its result and no output', async () => {
    const out = await worker.runOoxmlJobInProcess({ handler: 'test.read', buffer: await exceljsXlsx() }, TABLE);
    assert.deepEqual(out, { result: { relationships: 5 }, output: null, changes: null });
});

test('in process: an edit job returns the written package and what changed', async () => {
    const before = await exceljsXlsx();
    const out = await worker.runOoxmlJobInProcess({ handler: 'test.title', buffer: before, args: { title: 'Q3 & Q4' } }, TABLE);
    assert.deepEqual(out.changes, { touched: ['docProps/core.xml'], added: [], removed: [] });
    assertPackageDiff(before, out.output, { touched: ['docProps/core.xml'], spans: { 'docProps/core.xml': [out.result.splice] } });
});

test('a handler that is not in the table is refused before anything is opened', async () => {
    await assert.rejects(worker.runOoxmlJobInProcess({ handler: 'toString', buffer: Buffer.alloc(0) }, TABLE), { code: 'invalid_job' });
    await assert.rejects(worker.runOoxmlJob({ handler: '../../../etc/passwd', buffer: Buffer.alloc(0) }), { code: 'invalid_job' });
});

test('through the parse worker pool: the probe job reads the package on a worker thread', async () => {
    const buffer = await exceljsXlsx();
    const out = await worker.runOoxmlJob({ handler: 'package.probe', buffer });
    assert.equal(out.output, null);
    assert.equal(out.result.format.format, 'xlsx');
    assert.equal(out.result.sourceSize, buffer.length);
    assert.equal(out.result.sourceHash, require('node:crypto').createHash('sha256').update(buffer).digest('hex'));
    assert.ok(out.result.parts.some((p) => p.name === 'xl/workbook.xml' && p.xml && p.status === 'original'));
});

test('through the pool: a refusal comes back as the same typed error', async () => {
    await assert.rejects(worker.runOoxmlJob({ handler: 'package.probe', buffer: Buffer.from('not a zip') }), (err) => {
        assert.equal(err.name, 'OfficeFileError');
        assert.equal(err.code, 'not_office');
        return true;
    });
});

test('a job past OFFICE_EDIT_TIMEOUT_MS is stopped and reported as timeout', async () => {
    const saved = process.env.OFFICE_EDIT_TIMEOUT_MS;
    process.env.OFFICE_EDIT_TIMEOUT_MS = '150';
    await pool._useWorkerScript(path.join(__dirname, '..', 'documentParseWorker.hang.fixture.js'));
    try {
        await assert.rejects(worker.runOoxmlJob({ handler: 'package.probe', buffer: await exceljsXlsx() }), { code: 'timeout' });
    } finally {
        await pool._useWorkerScript(null);
        if (saved === undefined) delete process.env.OFFICE_EDIT_TIMEOUT_MS;
        else process.env.OFFICE_EDIT_TIMEOUT_MS = saved;
    }
});

test('the pool failures map to typed errors; the deadline and caps travel with the job', async () => {
    const seen = [];
    const fail = (kind) => async (job, timeoutMs) => {
        seen.push([job.kind, job.handler, timeoutMs, typeof job.limits.maxFileBytes]);
        throw Object.assign(new Error('x'), { name: 'DocumentParseError', kind });
    };
    const buffer = await exceljsXlsx();
    await assert.rejects(worker.runOoxmlJob({ handler: 'package.probe', buffer }, { runJobInWorker: fail('memory') }), { code: 'too_large' });
    await assert.rejects(worker.runOoxmlJob({ handler: 'package.probe', buffer }, { runJobInWorker: fail('worker') }), { code: 'worker_failed' });
    await assert.rejects(worker.runOoxmlJob({ handler: 'package.probe', buffer }, { runJobInWorker: async () => undefined }), { code: 'worker_failed' });
    assert.deepEqual(seen[0], ['ooxml', 'package.probe', 30000, 'number']);
});

test('the worker reply is rebuilt: output bytes as a Buffer, errors as OfficeFileError', async () => {
    const reply = await worker.runOoxmlJobMessage({ kind: 'ooxml', handler: 'package.probe', buffer: new Uint8Array(await exceljsXlsx()), limits: { maxFileBytes: 0, maxEntries: 0, maxTotalBytes: 0, maxPartBytes: 0 } });
    assert.equal(reply.ok, true);
    const refused = await worker.runOoxmlJobMessage({ kind: 'ooxml', handler: 'package.probe', buffer: Buffer.from('x'), limits: { maxFileBytes: 0, maxEntries: 0, maxTotalBytes: 0, maxPartBytes: 0 } });
    assert.deepEqual(refused, { ok: false, error: { code: 'not_office', message: 'This file is not a Word, Excel or PowerPoint file.', detail: 'not_a_zip' } });
    const out = await worker.runOoxmlJob({ handler: 'package.probe', buffer: Buffer.from('x') }, { runJobInWorker: async () => ({ ok: true, value: { result: 1, output: new Uint8Array([1, 2]), changes: null } }) });
    assert.ok(Buffer.isBuffer(out.output));
});

test('a file over the size cap is refused on the calling thread', async () => {
    const saved = process.env.OFFICE_EDIT_MAX_FILE_BYTES;
    process.env.OFFICE_EDIT_MAX_FILE_BYTES = '10';
    try {
        let called = false;
        await assert.rejects(worker.runOoxmlJob({ handler: 'package.probe', buffer: Buffer.alloc(11) }, { runJobInWorker: async () => { called = true; } }), { code: 'too_large' });
        assert.equal(called, false);
    } finally {
        if (saved === undefined) delete process.env.OFFICE_EDIT_MAX_FILE_BYTES;
        else process.env.OFFICE_EDIT_MAX_FILE_BYTES = saved;
    }
});

test('OFFICE_EDIT_TIMEOUT_MS=0 runs the job on the calling thread', async () => {
    const saved = process.env.OFFICE_EDIT_TIMEOUT_MS;
    process.env.OFFICE_EDIT_TIMEOUT_MS = '0';
    try {
        const out = await worker.runOoxmlJob({ handler: 'package.probe', buffer: await exceljsXlsx() }, { runJobInWorker: async () => assert.fail('no worker') });
        assert.equal(out.result.format.format, 'xlsx');
    } finally {
        if (saved === undefined) delete process.env.OFFICE_EDIT_TIMEOUT_MS;
        else process.env.OFFICE_EDIT_TIMEOUT_MS = saved;
    }
});
