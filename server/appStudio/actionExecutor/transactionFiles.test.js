'use strict';

require('../../testUtils/registerFeatures');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createSqliteBlobEngine } = require('../../stores/lib/sqliteBlobEngine');
const { transactionAttachmentId } = require('../../stores/lib/studioAttachmentObject.mts');
const { ddlForTable } = require('../../core/dataEngine/dataModel/ddl');
const { runInTestWorld } = require('../../utils/testWorld.mts');
const { transactionStep } = require('./transactionStep.mts');
const { splitFileSubmission } = require('../transactionFileRules.mts');

const ctx = { actionId: 'act_submit', viewerId: 'owner', role: 'owner', vars: {}, formValues: {} };
const table = {
    id: 'tbl_reviews', key: 'reviews', name: 'Reviews', access: { default: 'app', roles: {}, rowFilters: {} },
    fields: [{ id: 'fld_state', key: 'state', type: 'text' }, { id: 'fld_report', key: 'report', type: 'file' },
        { id: 'fld_list', key: 'list', type: 'file' }],
};
const model = { modelVersion: 1, tables: [table], roles: [] };
const stat = value => ({ kind: 'static', value });
const variable = name => ({ kind: 'formula', expr: 'vars.' + name });
const pdf = { kind: 'generate_document', format: 'pdf', fileName: stat('Summary'), content: stat('Summary'), resultVar: 'report' };
const sheet = { kind: 'generate_file', format: 'xlsx', fileName: stat('Items'), rows: stat([{ item: 'One' }]), resultVar: 'list' };
const write = { kind: 'create_record', tableId: table.id, resultVar: 'review',
    values: { state: stat('approved'), report: variable('report'), list: variable('list') } };
const tx = { kind: 'transaction', prepareFiles: true, idempotencyKey: stat('form-12'), steps: [pdf, sheet, write] };

// One engine per process, as in the server. Each test has a separate app database.
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-file-commit-'));
const db = createSqliteBlobEngine({
    businessRules: true, workDir, buildKey: (owner, id) => owner + '/' + id, metaTable: 'studio_apps',
    entityLabel: 'Studio', logPrefix: 'TestFiles', storage: { isAvailable: () => false },
    runQuery: async () => ({ rowCount: 1, rows: [] }), statementTimeoutMs: 12000,
});
test.after(async () => { await db.closeAll(); fs.rmSync(workDir, { recursive: true, force: true }); });

/** Exercise real receipts, constraints and rollback. Keep the attachment ledger in memory. */
async function setup(t, { realPdf = false, dataModel = model } = {}) {
    const app = { id: 'app_' + randomUUID(), userId: ctx.viewerId };
    await db.exec(app.userId, app.id, ddlForTable(table, { dialect: 'sqlite', rowScope: 'all' }));
    const rows = async () => (await db.query(app.userId, app.id, 'SELECT * FROM reviews')).rows;
    const ledger = require('../../stores/studioAppDataStore');
    const storage = require('../../stores/storageStore');
    const pending = new Map();
    const blobs = new Map();
    const controls = { scans: 0, rejectScan: 0, uploads: 0, rejectUpload: 0, refuseBind: false };
    const mock = (target, key, fn) => t.mock.method(target, key, fn);
    mock(require('../../stores/studioAppDbStore'), 'query', (...args) => db.query(...args));
    if (realPdf) {
        const provider = require('../../services/browserProvider.js');
        t.after(() => provider.__setDepsForTests());
        provider.__setDepsForTests({
            pwtRunner: { getBrowserEndpoint: async () => { throw new Error('no browser in this test'); } },
        });
    } else {
        mock(require('../../core/documents/render/documentRenderer'), 'renderDocument', async () => ({
            buffer: Buffer.from('%PDF-test'), contentType: 'application/pdf', marking: null, degraded: false,
        }));
    }
    mock(require('../studioAppQuota'), 'assertAttachmentQuota', async () => {});
    mock(require('../mailboxAttachments'), 'assertAttachmentTotalBytes', async () => {});
    mock(require('../../middleware/uploadGuard'), 'scanBuffer', async () => ({ clean: ++controls.scans !== controls.rejectScan }));
    mock(storage, 'isAvailable', () => true);
    mock(storage, 'uploadFile', async (key, bytes) => {
        if (++controls.uploads === controls.rejectUpload) throw new Error('upload interrupted');
        blobs.set(key, bytes);
    });
    mock(storage, 'deleteFile', async key => {
        await controls.beforeDelete?.(key);
        return blobs.delete(key);
    });
    function scoped(id, owner) {
        assert.equal(id, app.id);
        assert.equal(owner, app.userId);
    }
    mock(ledger, 'addAttachment', async (id, owner, entry) => {
        scoped(id, owner);
        assert.equal(entry.recordId ?? null, null);
        assert.equal(entry.isolatedObject, true);
        const row = { ...entry, id: transactionAttachmentId(), uploadRevision: 0 };
        pending.set(row.id, row);
        return row;
    });
    mock(ledger, 'setAttachmentScan', async (key, id, owner, scan) => {
        scoped(id, owner);
        Object.assign(pending.get(key), scan);
    });
    mock(ledger, 'getAttachment', async (key, id, owner, visitor, userId) => {
        scoped(id, owner);
        const row = pending.get(key);
        return row && { ...row, isOwnUpload: !visitor && row.uploadedByUser === userId };
    });
    mock(ledger, 'reserveUploads', async (ids, id, owner) => {
        scoped(id, owner);
        return !controls.refuseBind && ids.every(key => pending.get(key)?.scanned);
    });
    mock(ledger, 'releaseUploads', async () => {});
    mock(ledger, 'discardPendingUpload', async (key, id, owner, revision, actor) => {
        scoped(id, owner);
        assert.equal(revision, pending.get(key).uploadRevision);
        assert.equal(actor.userId, pending.get(key).uploadedByUser);
        return pending.delete(key);
    });
    const run = (step = tx, actor = ctx, extra = {}) => transactionStep(app, dataModel, step, actor, {
        db, quota: { assertRowQuota: async () => {}, assertDbByteQuota: async () => {} },
        records: { bumpVersion: async () => {}, bumpCount: async () => {} }, ...extra,
    });
    return { app, run, pending, blobs, controls, rows };
}

test('the record and both scanned file references commit once, even on replay', async t => {
    const { run, rows, pending, blobs, controls } = await setup(t);
    const first = await run();
    assert.equal(first.ok, true, first.error);
    assert.equal(first.result.count, 3);
    const { report, list, review } = first.result.vars;
    assert.equal(report.mime, 'application/pdf');
    assert.match(list.mime, /spreadsheet/);
    assert.equal(list.rowCount, 1);
    assert.equal(controls.scans, 2);
    assert.equal(pending.size, 2);
    assert.ok([...blobs.values()].some(bytes => bytes.toString('ascii', 0, 2) === 'PK'));
    const [row] = await rows();
    assert.equal(row.id, review.id);
    assert.equal(row.state, 'approved');
    assert.equal(JSON.parse(row.report).fileId, report.fileId);
    assert.equal(JSON.parse(row.list).fileId, list.fileId);
    const original = [...blobs.keys()];
    const replay = await run();
    assert.equal(replay.code, 'transaction_duplicate', replay.error);
    assert.equal(replay.retryable, false);
    assert.equal((await rows()).length, 1);
    assert.deepEqual([...pending.keys()], [report.fileId, list.fileId]);
    assert.deepEqual([...blobs.keys()], original);
});

test('a concurrent retry can commit identical bytes while rollback is deleting the first object', async t => {
    const { app, run, blobs, controls, pending, rows } = await setup(t);
    const saved = { ...write, values: { report: variable('report') } };
    const missing = { ...saved, kind: 'update_record', recordId: stat('missing') };
    let retry;
    let deleted;
    // The failed submission has released its ledger row and is waiting for storage.
    controls.beforeDelete = async key => {
        controls.beforeDelete = undefined;
        deleted = key;
        retry = await run({ ...tx, steps: [pdf, saved] });
    };
    const rolledBack = await run({ ...tx, steps: [pdf, missing] });
    assert.equal(rolledBack.code, 'transaction_rolled_back');
    assert.equal(retry.ok, true, retry.error);
    const [row] = await rows();
    const file = pending.get(JSON.parse(row.report).fileId);
    const key = require('../../stores/storageStore').buildStudioAppAttachmentKey(app.userId, app.id, file.sha256, file.id);
    assert.notEqual(key, deleted);
    assert.equal(blobs.size, 1);
    assert.equal(blobs.get(key).toString(), '%PDF-test');
});

test('a member can save a real PDF and XLSX under their own identity, without data from another app', async t => {
    const { run, pending, blobs, rows } = await setup(t, { realPdf: true });
    const actor = { ...ctx, viewerId: 'staff', role: 'app' };
    const out = await run(tx, actor);
    assert.equal(out.ok, true, out.error);
    assert.equal(out.result.vars.report.degraded, true);
    assert.ok([...blobs.values()].some(bytes => bytes.toString('ascii', 0, 5) === '%PDF-'));
    assert.ok([...blobs.values()].some(bytes => bytes.toString('ascii', 0, 2) === 'PK'));
    assert.ok([...pending.values()].every(row => row.uploadedByUser === actor.viewerId));
    assert.equal((await rows())[0].created_by, actor.viewerId);
});

test('a failed second scan or upload leaves no approval and the same key can be retried', async t => {
    const { run, rows, pending, blobs, controls } = await setup(t);
    controls.rejectScan = 2;
    const failed = await run();
    assert.equal(failed.ok, false);
    assert.match(failed.error, /scan/);
    assert.equal(controls.uploads, 1);
    assert.equal(pending.size, 0);
    assert.equal(blobs.size, 0);
    controls.rejectUpload = 3;
    await assert.rejects(run(), /upload interrupted/);
    assert.equal(pending.size, 0);
    assert.equal(blobs.size, 0);
    assert.deepEqual(await rows(), []);
    assert.equal((await run()).ok, true);
});

test('a partial spreadsheet or exhausted row budget cannot approve a record', async t => {
    const { run, rows, pending, blobs } = await setup(t);
    const previous = process.env.STUDIO_APP_EXPORT_MAX_ROWS;
    process.env.STUDIO_APP_EXPORT_MAX_ROWS = '1';
    t.after(() => {
        if (previous === undefined) delete process.env.STUDIO_APP_EXPORT_MAX_ROWS;
        else process.env.STUDIO_APP_EXPORT_MAX_ROWS = previous;
    });
    const tall = { ...sheet, rows: stat([{ item: 'one' }, { item: 'two' }]) };
    const partial = await run({ ...tx, steps: [pdf, tall, write] });
    assert.equal(partial.code, 'transaction_file_truncated');
    await assert.rejects(run(tx, ctx, { quota: { assertRowQuota: async () => { throw new Error('row limit'); } } }), /row limit/);
    assert.equal(pending.size, 0);
    assert.equal(blobs.size, 0);
    assert.deepEqual(await rows(), []);
});

test('a failure refreshing derived values after the commit cannot turn a save into a retry', async t => {
    const { run, rows, pending } = await setup(t);
    const result = await run(tx, ctx, { derive: () => { throw new Error('refresh unavailable'); } });
    assert.equal(result.ok, true);
    assert.match(result.notes[0], /records were saved/i);
    assert.equal((await rows()).length, 1);
    assert.equal(pending.size, 2);
});

test('unbound files, a refused reservation or a stale review roll back every record and file link', async t => {
    const { run, rows, pending, blobs, controls } = await setup(t);
    const missing = { ...write, values: { state: stat('approved'), report: variable('report') } };
    assert.equal((await run({ ...tx, steps: [pdf, sheet, missing] })).code, 'transaction_file_unbound');
    controls.refuseBind = true;
    assert.equal((await run()).ok, false);
    controls.refuseBind = false;
    const stale = { kind: 'update_record', recordId: stat('rec_missing'), tableId: table.id,
        values: { state: stat('reviewed') }, expectedUpdatedAt: stat('2026-01-01') };
    const refused = await run({ ...tx, steps: [...tx.steps, stale] });
    assert.equal(refused.code, 'transaction_rolled_back', refused.error);
    assert.equal(pending.size, 0);
    assert.equal(blobs.size, 0);
    assert.deepEqual(await rows(), []);
});

test('the same submission can retry a real version conflict, but cannot overwrite an intervening change', async t => {
    const { run, rows, pending } = await setup(t);
    const create = { ...write, values: { state: stat('open') } };
    await run({ kind: 'transaction', steps: [create] });
    const [existing] = await rows();
    const save = expectedUpdatedAt => run({ ...tx, steps: [pdf, sheet, {
        ...write, kind: 'update_record', recordId: stat(existing.id), expectedUpdatedAt,
    }] });
    assert.equal((await save(stat('2000-01-01T00:00:00.000Z'))).code, 'transaction_rolled_back');
    assert.equal((await save(variable('missingTimestamp'))).code, 'transaction_invalid');
    assert.equal((await rows())[0].state, 'open');
    assert.equal(pending.size, 0);
    const accepted = await save(stat(existing.updated_at));
    assert.equal(accepted.ok, true, accepted.error);
    assert.equal((await rows())[0].state, 'approved');
    assert.equal(pending.size, 2);
});

test('public, mismatched and test identities cannot generate files, nor can a denied table write', async t => {
    const { run, controls } = await setup(t);
    for (const actor of [{}, { ...ctx, dryRun: true }, { ...ctx, viewerId: 'other' },
        { ...ctx, viewerId: 'anon:123', role: 'member' }, { ...ctx, viewer: { id: 'other', role: 'member' } }]) {
        assert.equal((await run(tx, actor)).code, 'transaction_file_access');
    }
    const testRun = await runInTestWorld(() => run());
    assert.equal(testRun.value.code, 'transaction_file_access');
    await assert.rejects(run(tx, ctx, { rls: { assertCanWrite() { throw new Error('denied'); } } }), /denied/);
    assert.equal((await run({ ...tx, prepareFiles: false })).code, 'transaction_invalid');
    assert.equal(controls.scans, 0);
    assert.equal(controls.uploads, 0);
});

test('the editor keeps file preparation in schema 10 and rejects unsafe structures at save time', () => {
    const { canonicalizeAppDefinition } = require('../canonicalize');
    const { emptyDefinition } = require('../componentSpecs');
    const { validateAppDefinition } = require('../validate');
    const definition = emptyDefinition('Review');
    definition.actions = { act_submit: { kind: 'sequence', steps: [tx] } };
    const { def } = canonicalizeAppDefinition(definition);
    const saved = def.actions.act_submit.steps[0];
    assert.equal(def.schemaVersion, 10);
    assert.equal(saved.prepareFiles, true);
    const errors = () => validateAppDefinition(def, { dataModel: model }).errors;
    assert.deepEqual(errors(), []);
    delete saved.idempotencyKey;
    assert.ok(errors().some(e => e.code === 'action.transaction_files'));
    delete saved.prepareFiles;
    assert.ok(errors().some(e => e.code === 'action.transaction_child_kind'));
});

test('only a bounded file prefix, a retry key and local single-record changes are accepted', () => {
    for (const steps of [[pdf], [write], [write, pdf], [pdf, sheet, { ...pdf, resultVar: 'third' }, write],
        [pdf, { ...write, resultVar: 'report' }], [{ ...pdf, resultVar: '__proto__' }, write], [{ ...pdf, resultVar: null }, write],
        [{ ...pdf, attachToRecordId: stat('rec_one') }, write], [{ ...pdf, allowedImageUrls: ['https://example.invalid'] }, write],
        [{ ...sheet, rows: { kind: 'records' } }, write], [pdf, { ...write, guard: stat(true) }],
        [pdf, { ...write, filter: [] }], [pdf, { kind: 'send_email' }], [pdf, { kind: 'delete_record' }]]) {
        assert.equal(typeof splitFileSubmission({ ...tx, steps }), 'string', JSON.stringify(steps));
    }
    assert.equal(typeof splitFileSubmission({ ...tx, idempotencyKey: undefined }), 'string');
    assert.equal(typeof splitFileSubmission(tx), 'object');
});

const finish = { kind: 'create_record', tableId: table.id, values: { state: stat('finished') }, resultVar: 'submission' };
const create = { kind: 'create_record', tableId: table.id, values: { state: variable('entry.title') } };
const update = { ...create, kind: 'update_record', recordId: { kind: 'formula', expr: 'item.id' } };
const group = (name, template = create) => ({
    kind: 'loop', source: variable(name), itemVar: 'entry', indexVar: 'position', steps: [template],
});
const grouped = (...steps) => ({ kind: 'transaction', groupRows: true, idempotencyKey: stat('submission-1'), steps });
const entries = (n, tag) => Array.from({ length: n }, (_, i) => ({ title: tag + i }));

test('two full groups and a status commit as one submission with bounded results and no duplicate on replay', async t => {
    const { run, rows } = await setup(t);
    const actor = { ...ctx, vars: { one: entries(200, 'A'), two: entries(200, 'B'), entry: 'untouched' } };
    const step = grouped(group('one'), group('two'), finish);
    const quotas = [];
    const out = await run(step, actor, {
        quota: { assertRowQuota: async (...args) => quotas.push(args.slice(1)), assertDbByteQuota: async () => {} },
    });
    assert.equal(out.ok, true, out.error);
    assert.deepEqual(quotas, [[table.key, 401, 401]]);
    assert.equal(out.result.count, 3);
    assert.deepEqual(out.result.results, [{ count: 200 }, { count: 200 }, out.result.vars.submission]);
    assert.equal(actor.vars.entry, 'untouched');
    assert.equal((await run(step, actor)).code, 'transaction_duplicate');
    const saved = await rows();
    assert.equal(saved.length, 401);
    assert.deepEqual(saved.map(r => r.state).sort(), [...actor.vars.one, ...actor.vars.two].map(r => r.title).concat('finished').sort());
    assert.equal(saved.find(r => r.id === out.result.vars.submission.id).state, 'finished');
});

test('a failed second group and a failed final status both roll back earlier groups and release the retry key', async t => {
    const { run, rows } = await setup(t);
    const actor = { ...ctx, vars: { one: entries(12, 'A'), two: [{ id: 'missing', title: 'B' }] } };
    const missing = { ...update, recordId: stat('missing'), values: finish.values };
    for (const step of [grouped(group('one'), group('two', update), finish), grouped(group('one'), group('two'), missing)]) {
        const out = await run(step, actor);
        assert.equal(out.code, 'transaction_rolled_back', out.error);
        assert.deepEqual(await rows(), []);
    }
    assert.equal((await run(grouped(group('one'), group('two'), finish), actor)).ok, true);
    assert.equal((await rows()).length, 14);
});

test('visitor submissions enforce own-row access per item and never take an actor or a table from the input', async t => {
    const access = { default: 'none', roles: { public: { create: true, update: 'own', read: 'own' } } };
    const { run, rows } = await setup(t, { dataModel: { ...model, tables: [{ ...table, access }] } });
    const first = { ...ctx, role: 'public', viewerId: 'anon:first' };
    const second = { ...first, viewerId: 'anon:second' };
    const initial = { kind: 'transaction', steps: [finish] };
    const seed = async actor => (await run(initial, actor)).result.vars.submission.id;
    const own = await seed(first);
    const other = await seed(second);
    const step = grouped(group('items', update), finish);
    const row = id => ({ id, title: 'updated', kind: 'delete_record', viewerId: second.viewerId, tableId: 'other' });
    const submit = items => run(step, { ...first, vars: { items } });
    assert.equal((await submit([row(own), row(other)])).code, 'transaction_rolled_back');
    assert.equal((await submit([row(own), row(own)])).ok, false);
    assert.deepEqual((await rows()).map(r => r.state), ['finished', 'finished']);
    const accepted = await submit([row(own)]);
    assert.equal(accepted.ok, true, accepted.error);
    const after = await rows();
    assert.equal(after.find(r => r.id === own).state, 'updated');
    assert.equal(after.find(r => r.id === other).state, 'finished');
    assert.equal(after.find(r => r.id === accepted.result.vars.submission.id).created_by, first.viewerId);
});

test('a grouped submission can stage files, roll back and then save every row and file reference together', async t => {
    const { run, pending, blobs, rows } = await setup(t);
    const actor = { ...ctx, vars: { items: entries(3, 'A') } };
    const step = { ...grouped(pdf, sheet, group('items'), write), prepareFiles: true };
    const bad = { ...write, kind: 'update_record', recordId: stat('missing') };
    assert.equal((await run({ ...step, steps: [...step.steps.slice(0, -1), bad] }, actor)).code, 'transaction_rolled_back');
    assert.equal(pending.size, 0);
    assert.equal(blobs.size, 0);
    assert.deepEqual(await rows(), []);
    const out = await run(step, actor);
    assert.equal(out.ok, true, out.error);
    assert.deepEqual(out.result.results[2], { count: 3 });
    assert.equal(out.result.count, 4);
    assert.equal(pending.size, 2);
    const saved = await rows();
    assert.equal(saved.length, 4);
    assert.equal(JSON.parse(saved.find(r => r.state === 'approved').report).fileId, out.result.vars.report.fileId);
});

test('grouped writes reject missing, malformed and oversized groups without truncation or partial saves', async t => {
    const { run, rows } = await setup(t);
    const loop = group('items');
    const valid = grouped(loop, finish);
    const actor = { ...ctx, vars: { items: entries(2, 'A') } };
    for (const items of [[], null, [null], ['string'], entries(201, 'A')]) {
        assert.equal((await run(valid, { ...ctx, vars: { items } })).code, 'transaction_invalid');
    }
    assert.equal((await run(valid, {})).code, 'transaction_invalid');
    assert.equal((await run(valid, { ...actor, viewer: { id: 'someone_else', role: 'owner' } })).code, 'transaction_invalid');
    const repeated = { ...create, values: { state: stat('x'.repeat(24000)) } };
    const large = grouped(group('items', repeated), finish);
    assert.equal((await run(large, { ...actor, vars: { items: entries(200, 'A') } })).code, 'transaction_too_large');
    assert.equal((await run({ ...valid, idempotencyKey: undefined }, actor)).code, 'transaction_invalid');
    assert.equal((await run({ ...valid, groupRows: false }, actor)).code, 'transaction_invalid');
    for (const patch of [{ guard: stat(false) }, { onError: [] }, { itemVar: '__proto__' }, { indexVar: 'entry' },
        { maxIterations: 1 }, { maxIterations: 201 }, { steps: [create, create] }, { steps: [{ ...update, filter: [] }] },
        { steps: [{ ...create, guard: stat(true) }] }, { steps: [{ ...create, kind: 'delete_record' }] },
        { source: { kind: 'records', tableId: table.id } }]) {
        assert.equal((await run(grouped({ ...loop, ...patch }, finish), actor)).code, 'transaction_invalid');
    }
    assert.deepEqual(await rows(), []);
});

test('schema 10 preserves grouped templates and validates their nested writes', () => {
    const { canonicalizeAppDefinition } = require('../canonicalize');
    const { emptyDefinition } = require('../componentSpecs');
    const { validateAppDefinition } = require('../validate');
    const definition = emptyDefinition('Submission');
    definition.actions = { act_submit: { kind: 'sequence', steps: [grouped(group('one'), group('two', update), finish)] } };
    const { def } = canonicalizeAppDefinition(definition);
    const saved = def.actions.act_submit.steps[0];
    assert.equal(saved.groupRows, true);
    const errors = () => validateAppDefinition(def, { dataModel: model }).errors;
    assert.deepEqual(errors(), []);
    saved.steps[0].steps[0].kind = 'delete_record';
    assert.ok(errors().some(e => e.code === 'action.transaction_groups'));
});
