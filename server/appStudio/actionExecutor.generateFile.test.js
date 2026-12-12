/**
 * App Studio — generate_file step (rows → real CSV/XLSX bytes in the app's
 * attachment store).
 *
 * executeDataStep runs with the REAL queryCompiler + rlsGateway + stepDataSource
 * (so a `records` rows binding really compiles a SELECT), the REAL officegen
 * renderer (so the uploaded bytes are asserted, not a stub's echo) and the REAL
 * uploadGuard scanBuffer (so the dirty-scan path is a genuine EICAR verdict).
 * Only the stores + quota modules are stubbed.
 *
 * Run: cd server && node --test appStudio/actionExecutor.generateFile.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

function stub(path, exports) {
    const filename = require.resolve(path);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

// ── Record/query plumbing ────────────────────────────────────────────────────
// The app's rows live in its real engine: better-sqlite3 with the planner's
// tables (testUtils/linkedEngines.testkit.js, which boots PGlite beside it).
const { bootLinkedEngines } = require('../testUtils/linkedEngines.testkit');
const execCalls = [];
const queryCalls = [];
/** @type {{ sqlite: any }} */
let engines;
const closers = [];
/** Replace the orders the app holds. */
async function setOrders(rows) {
    await engines.sqlite.run('DELETE FROM orders', []);
    for (const r of rows) await engines.sqlite.run('INSERT INTO orders (id, cad_bestand, aantal, x, created_at) VALUES (?, ?, ?, ?, ?)', [r.id, r.cad_bestand, r.aantal, r.x, r.created_at]);
}
stub('../stores/studioAppDbStore', {
    query: async (ownerId, appId, sql, params) => { queryCalls.push({ sql, params }); return { rows: await engines.sqlite.all(sql, params) }; },
    exec: async (ownerId, appId, sql, params) => { execCalls.push({ ownerId, appId, sql, params }); return { changes: 1, lastInsertRowid: 0 }; },
    batch: async (ownerId, appId, statements) => statements.map(() => ({ changes: 1 })),
    sizeBytes: async () => 0,
});

const { installAttachmentPipeline } = require('../testUtils/attachmentPipeline.testkit');
const { ledgerCalls, uploads, deletedBlobs, pipe } = installAttachmentPipeline();

const actionExecutor = require('./actionExecutor');
const { EICAR } = require('../middleware/uploadGuard'); // REAL scanBuffer's own test string
const { CONTENT_TYPES } = require('../core/documents/office/officegen');

const OWNER = 'owner-1';
const app = { id: 'app-1', userId: OWNER, organizationId: 'org-1', name: 'Ops' };
const model = {
    modelVersion: 1,
    tables: [{
        id: 'tbl_ord', key: 'orders', name: 'Orders',
        fields: [
            { id: 'f_c', key: 'cad_bestand', type: 'text' },
            { id: 'f_a', key: 'aantal', type: 'number', subtype: 'integer' },
            { id: 'f_x', key: 'x', type: 'text' },
        ],
        access: { default: 'app', roles: {}, rowFilters: {} },
    }],
    roles: [], roleMapping: { default: 'app', byGroup: {} },
};
function ctx(extra = {}) { return { viewerId: OWNER, role: 'owner', orgId: 'org-1', formValues: {}, vars: {}, viewer: { id: OWNER }, ...extra }; }

// The portal-format column profile: mixed order keys, a constant column and an
// inactive one — exactly what a columns TABLE row-set resolves to.
const PORTAL_COLUMNS = [
    { name: 'cadfile', from: 'cad_bestand', order: 1 },
    { name: 'Orientation', value: '8', order: 2 },
    { name: 'Inactive', from: 'x', active: false },
    { name: 'Quantity', from: 'aantal', order: 3 },
];

function step(extra = {}) {
    return {
        kind: 'generate_file',
        rows: { kind: 'records', tableId: 'tbl_ord' },
        columns: { kind: 'static', value: PORTAL_COLUMNS },
        format: 'csv',
        delimiter: ';',
        fileName: { kind: 'static', value: 'jobs' },
        ...extra,
    };
}

test.before(async () => { engines = await bootLinkedEngines(model, closers); });
test.after(() => { for (const close of closers) close(); });
test.beforeEach(async () => {
    execCalls.length = 0;
    queryCalls.length = 0;
    // Newest first is the default read order: r1 is the newer row.
    await setOrders([
        { id: 'r1', cad_bestand: 'a.step', aantal: 2, x: 'ignore-me', created_at: '2026-09-02T00:00:00.000Z' },
        { id: 'r2', cad_bestand: 'b.step', aantal: 5, x: 'ignore-me', created_at: '2026-09-01T00:00:00.000Z' },
    ]);
    ledgerCalls.addAttachment.length = 0;
    ledgerCalls.setAttachmentScan.length = 0;
    pipe.addAttachmentThrows = null;
    pipe.attachmentQuotaThrows = null;
    uploads.length = 0;
    deletedBlobs.length = 0;
    pipe.storageAvailable = true;
});

// ── happy path ───────────────────────────────────────────────────────────────

test('generate_file: renders the portal profile into real CSV bytes and a bare descriptor', async () => {
    const r = await actionExecutor.executeDataStep(app, model, step(), ctx());
    assert.strictEqual(r.ok, true, r.error);

    // The uploaded bytes are the deliverable — decode and assert them exactly:
    // BOM, ordered active columns only, the constant on every row, CRLF ends.
    assert.strictEqual(uploads.length, 1);
    const text = uploads[0].buffer.toString('utf8');
    assert.strictEqual(text, '﻿cadfile;Orientation;Quantity\r\na.step;8;2\r\nb.step;8;5\r\n');
    assert.ok(text.startsWith('﻿'), 'UTF-8 BOM present (Dutch Excel needs it)');
    assert.ok(!text.includes('Inactive'), 'active:false column is dropped');
    assert.ok(!text.includes('ignore-me'), 'and its data never leaks into the file');
    assert.strictEqual(uploads[0].contentType, 'text/csv');

    // The result is the BARE studio_attachment descriptor.
    assert.deepStrictEqual(r.result, {
        kind: 'studio_attachment',
        fileId: 'led-1',
        name: 'jobs.csv',
        mime: 'text/csv',
        size: uploads[0].buffer.length,
        rowCount: 2,
    });
    // …and the ledger row was marked scanned (three consumers key off it).
    assert.strictEqual(ledgerCalls.setAttachmentScan.length, 1);
    assert.deepStrictEqual(ledgerCalls.setAttachmentScan[0].patch, { scanned: true, quarantined: false });
});

test('generate_file: the rows binding really goes through stepDataSource (compiled SELECT)', async () => {
    await actionExecutor.executeDataStep(app, model, step(), ctx());
    assert.strictEqual(queryCalls.length, 1, 'one bounded query for the rows binding');
});

/** Run `fn` with STUDIO_APP_EXPORT_MAX_ROWS set, then put the old value back. */
async function withExportCap(value, fn) {
    const old = process.env.STUDIO_APP_EXPORT_MAX_ROWS;
    process.env.STUDIO_APP_EXPORT_MAX_ROWS = value;
    try { return await fn(); } finally {
        if (old === undefined) delete process.env.STUDIO_APP_EXPORT_MAX_ROWS; else process.env.STUDIO_APP_EXPORT_MAX_ROWS = old;
    }
}

test('generate_file: the export reads up to STUDIO_APP_EXPORT_MAX_ROWS, past the screen cap; 0 is unlimited', async () => {
    const limitOf = () => queryCalls[0].params[queryCalls[0].params.length - 1];
    await withExportCap('', async () => {
        await actionExecutor.executeDataStep(app, model, step(), ctx());
        assert.strictEqual(limitOf(), 100_001, 'the default export cap of 100000, plus the probe row');
    });
    queryCalls.length = 0;
    await withExportCap('1', async () => {
        const r = await actionExecutor.executeDataStep(app, model, step(), ctx());
        assert.strictEqual(r.ok, true, r.error);
        assert.strictEqual(r.result.rowCount, 1, 'a cap of one row writes one row');
    });
    queryCalls.length = 0;
    await withExportCap('0', async () => {
        const r = await actionExecutor.executeDataStep(app, model, step(), ctx());
        assert.strictEqual(r.ok, true, r.error);
        assert.strictEqual(r.result.rowCount, 2);
        assert.ok(limitOf() > 1e15, 'no row cap');
    });
});

// ── refusals before any I/O ──────────────────────────────────────────────────

test('generate_file: zero rows is a loud refusal, nothing uploaded', async () => {
    await setOrders([]);
    const r = await actionExecutor.executeDataStep(app, model, step(), ctx());
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /rows/i);
    assert.strictEqual(uploads.length, 0, 'no header-only file was written');
    assert.strictEqual(ledgerCalls.addAttachment.length, 0);
});

test('generate_file: unavailable storage is a clear error before any upload', async () => {
    pipe.storageAvailable = false;
    const r = await actionExecutor.executeDataStep(app, model, step(), ctx());
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /storage/i);
    assert.strictEqual(uploads.length, 0);
});

test('generate_file: an attachment-quota 409 surfaces as quota_exceeded and never costs an upload', async () => {
    pipe.attachmentQuotaThrows = Object.assign(new Error('Attachment storage is full'), {
        status: 409, code: 'quota_exceeded', limit: 100, used: 100,
    });
    const r = await actionExecutor.executeDataStep(app, model, step(), ctx());
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'quota_exceeded');
    assert.strictEqual(r.limit, 100);
    assert.strictEqual(uploads.length, 0, 'quota is asserted BEFORE bytes move');
});

// ── AV scan (the real scanBuffer) ────────────────────────────────────────────

test('generate_file: a dirty scan deletes the blob and refuses a ledger row', async () => {
    // A real EICAR cell in the rendered CSV — the genuine dirty-scan path, not
    // a stubbed verdict. (Static rows: the scan is about the BYTES, whatever
    // produced them.)
    await setOrders([]);
    const r = await actionExecutor.executeDataStep(app, model, step({
        rows: { kind: 'static', value: [{ name: EICAR }] },
        columns: { kind: 'static', value: [{ name: 'name', from: 'name' }] },
    }), ctx());

    assert.strictEqual(r.ok, false);
    assert.match(r.error, /scan/i);
    assert.strictEqual(uploads.length, 1, 'the blob was uploaded before the verdict');
    assert.strictEqual(deletedBlobs.length, 1, 'and deleted after it');
    assert.strictEqual(deletedBlobs[0], uploads[0].key, 'the same blob, healed');
    assert.strictEqual(ledgerCalls.addAttachment.length, 0, 'a dirty file never gets a ledger row');
});

// ── attachTo + ledger healing ────────────────────────────────────────────────

test('generate_file: attachTo links the ledger row to the record+field; absent → unlinked', async () => {
    const r1 = await actionExecutor.executeDataStep(app, model, step({
        attachToRecordId: { kind: 'static', value: 'rec_9' },
        attachToFieldKey: 'file',
    }), ctx());
    assert.strictEqual(r1.ok, true, r1.error);
    assert.strictEqual(ledgerCalls.addAttachment[0].row.recordId, 'rec_9');
    assert.strictEqual(ledgerCalls.addAttachment[0].row.fieldKey, 'file');

    ledgerCalls.addAttachment.length = 0;
    const r2 = await actionExecutor.executeDataStep(app, model, step(), ctx());
    assert.strictEqual(r2.ok, true, r2.error);
    assert.strictEqual(ledgerCalls.addAttachment[0].row.recordId, null);
    assert.strictEqual(ledgerCalls.addAttachment[0].row.fieldKey, null);
});

test('generate_file: a failed ledger write deletes the blob (no orphans) and fails with a reference, not the fault text', async () => {
    pipe.addAttachmentThrows = new Error('ledger db down');
    const r = await actionExecutor.executeDataStep(app, model, step(), ctx());
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /^The generate file step could not finish because of an internal error \(reference [0-9a-f]{8}\)\.$/, 'an internal fault names the step and a reference, never its own text');
    assert.strictEqual(r.code, 'internal');
    assert.strictEqual(uploads.length, 1);
    assert.strictEqual(deletedBlobs.length, 1, 'the blob does not outlive its ledger row');
    assert.strictEqual(deletedBlobs[0], uploads[0].key);
});

// ── formats + names ──────────────────────────────────────────────────────────

test('generate_file: format xlsx uploads real xlsx bytes under the xlsx content type', async () => {
    const r = await actionExecutor.executeDataStep(app, model, step({ format: 'xlsx' }), ctx());
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(uploads[0].contentType, CONTENT_TYPES.xlsx);
    assert.strictEqual(r.result.mime, CONTENT_TYPES.xlsx);
    assert.ok(r.result.name.endsWith('.xlsx'), `name gets the format extension: ${r.result.name}`);
    // ZIP magic — officegen really packaged a workbook.
    assert.strictEqual(uploads[0].buffer.subarray(0, 2).toString('latin1'), 'PK');
});

test('generate_file: the file name is stripped of path/illegal characters (incl the colon)', async () => {
    const r = await actionExecutor.executeDataStep(app, model, step({
        fileName: { kind: 'static', value: '..\\..\\evil<name>:2026.csv' },
    }), ctx());
    assert.strictEqual(r.ok, true, r.error);
    assert.ok(!/[/\\:<>|?*"\r\n;]/.test(r.result.name), `no path/illegal chars in ${r.result.name}`);
    assert.ok(r.result.name.endsWith('.csv'));
});
