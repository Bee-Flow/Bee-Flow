'use strict';

/**
 * The warehouse's builder tools (sourceReadTools.mts, sourceTools.mts, heldSources.mts,
 * dataModelView.mts) on fake dependencies: they refuse with the switch off or before the
 * declaration, inspection answers no value of a person column, a source is a draft without a
 * credential, removing one names what reads its table, and the calls that wait for a person are
 * held in the product and refused over MCP.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/warehouseTools.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { toolWorld, SOURCE_ID, RAW_ID } = require('./warehouseTools.testkit');
const read = require('./sourceReadTools.mts');
const write = require('./sourceTools.mts');
const { warehouseConfirmPrompt, mcpConfirmRefusal } = require('./heldSources.mts');
const { dataModelView } = require('./dataModelView.mts');
const { CONFIRMABLE_TOOLS, confirmationPrompt } = require('../../usecases/ai/appStudioBuilder/heldChanges.mts');
const { canonicalizeDataModel, validateDataModel } = require('../dataModel');

const NEW_SOURCE = {
    name: 'Orders', kind: 'rest', connection: { url: 'https://api.example.test/orders', credentialProvider: 'example_crm' },
    table: { key: 'orders_raw', fields: [{ key: 'order_no', type: 'text' }, { key: 'total', type: 'number' }] },
    load: { strategy: 'full', key: ['order_no'] },
};

const TOOLS = [
    ['app_list_saved_connections', read.listSavedConnections, {}],
    ['app_inspect_source', read.inspectSourceTool, { sourceId: SOURCE_ID }],
    ['app_run_data_job', read.runDataJobTool, { sourceId: SOURCE_ID, mode: 'trial' }],
    ['app_list_data_runs', read.listDataRunsTool, {}],
    ['app_upsert_source', write.upsertSourceTool, NEW_SOURCE],
    ['app_remove_source', write.removeSourceTool, { sourceId: SOURCE_ID }],
];

test('with the switch off (or before the declaration) every tool refuses, and reads or writes nothing', async () => {
    for (const [name, tool, args] of TOOLS) {
        const { draft, deps, calls } = toolWorld({ available: false });
        const answer = await tool(draft, args, deps);
        assert.match(String(answer.error), /STUDIO_WH_ENABLED/, name);
        assert.equal(answer.code, 'warehouse_off', name);
        assert.deepEqual([calls.reads, calls.persist.length, calls.runNow.length], [0, 0, 0], `${name}: nothing read or written`);
    }
});

test('inspection answers no value of a person column: by name, by subject field, and by what the guard found', async () => {
    const { draft, deps, rows } = toolWorld();
    const answer = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, deps);
    assert.equal(answer.error, undefined, JSON.stringify(answer));
    const text = JSON.stringify(answer);
    for (const r of rows) {
        assert.ok(!text.includes(r.email), 'no e-mail address');
        assert.ok(!text.includes(r.remark), 'no remark that names a person');
    }
    assert.ok(answer.rows.length <= 20, 'at most STUDIO_WH_AI_ROWS rows');
    assert.deepEqual(answer.rows[0], { ext_id: 'k1', amount: 1 });
    const personal = Object.fromEntries(answer.classification.map((c) => [c.key, c.kind]));
    assert.equal(personal.remark, 'name', 'the guard\'s finding classifies the remark column');
    assert.deepEqual(answer.keyCandidates[0], ['ext_id']);
    assert.ok(answer.personalColumns.some((c) => c.key === 'remark' && c.filled === 30));
});

test('without a guard (absent, degraded or failing) every filled text or JSON column counts as personal', async () => {
    for (const scan of [async () => null, async () => ({ degraded: true }), async () => { throw new Error('guard down'); }]) {
        const { draft, deps, rows } = toolWorld({ rows: [{ ext_id: 'k1', amount: 1, remark: 'Spoke with Person Number1', meta: { by: 'Person Number1' } }] });
        const answer = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, { ...deps, scan });
        assert.ok(!JSON.stringify(answer).includes('Person Number1'), 'no value of a column the guard could not read');
        assert.deepEqual(answer.scanUnavailable.columns.sort(), ['ext_id', 'meta', 'remark']);
        assert.match(answer.scanUnavailable.note, /not available/);
        assert.equal(rows[0].amount, 1);
    }
});

test('without a guard the owner still reads the columns it could not check; a column found by its name stays a profile', async () => {
    const { draft, deps } = toolWorld({ rows: [{ ext_id: 'k1', status: 'open', email: 'x@example.test' }] });
    const scan = async () => null;
    const owner = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, { ...deps, scan }, 'owner');
    assert.deepEqual(owner.rows[0], { ext_id: 'k1', status: 'open' }, 'the owner sees what the scan could not check, never the e-mail column');
    assert.deepEqual(owner.scanUnavailable.columns.sort(), ['ext_id', 'status'], 'and is told which columns the scan could not check');
    const trial = await read.runDataJobTool(draft, { sourceId: SOURCE_ID }, { ...deps, scan }, 'owner');
    assert.ok(JSON.stringify(trial.rows).includes('k1'));
    const ai = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, { ...deps, scan });
    assert.ok(!JSON.stringify(ai.rows).includes('open'), 'the AI does not');
});

test('the builder learns the format of a Dutch column from the inspection, and a source made with it loads every row', async () => {
    const rows = [{ ext_id: 'k1', datum: '25-01-2026', bedrag: '6588,83' }, { ext_id: 'k2', datum: '03-02-2026', bedrag: '1.234,50' }];
    const { draft, deps } = toolWorld({ rows });
    const insp = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, deps);
    const formats = { datum: { date: 'dmy' }, bedrag: { decimal: ',' } };
    assert.ok(insp.note.includes(`load.formats ${JSON.stringify(formats)}`), insp.note);
    const saved = await write.upsertSourceTool(draft, {
        ...NEW_SOURCE, table: { key: 'dutch_raw', fields: insp.columns.map((c) => ({ key: c.key, type: c.type })) }, load: { strategy: 'full', key: ['ext_id'], formats },
    }, deps);
    assert.equal(saved.saved, true, JSON.stringify(saved));
    const trial = await read.runDataJobTool(draft, { sourceId: saved.source.id }, deps);
    assert.deepEqual([trial.trial.rows, trial.trial.rejected], [2, 0], JSON.stringify(trial.trial.rejects));
});

test('the organisation\'s Privacy Shield shields what the AI reads, not the owner\'s own preview and test load', async () => {
    const { draft, deps } = toolWorld({ rows: [{ ext_id: 'k1', remark: 'open' }] });
    const shielded = { ...deps, payload: { ...deps.payload, shieldCategories: async () => ['Person'], detect: async () => null } };
    const ai = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, shielded);
    assert.deepEqual(ai.shield.withheld.sort(), ['ext_id', 'remark'], 'the guard could not answer: the AI gets no text');
    const owner = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, shielded, 'owner');
    assert.deepEqual([owner.rows[0], owner.shield], [{ ext_id: 'k1', remark: 'open' }, undefined]);
    const trial = await read.runDataJobTool(draft, { sourceId: SOURCE_ID }, shielded, 'owner');
    assert.ok(JSON.stringify(trial.rows).includes('open'));
});

test('a text column proposed as a date or number because of how it is written is still scanned as text, and unchecked without a guard', async () => {
    const rows = [{ ext_id: 'k1', reach: '06 12345678', since: '12-03-1985', saldo: '1.234,56' }, { ext_id: 'k2', reach: '+31 6 87654321', since: '25-11-1990', saldo: '99,00' }];
    const { draft, deps } = toolWorld({ rows });
    const down = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, { ...deps, scan: async () => null });
    assert.deepEqual(down.scanUnavailable.columns.sort(), ['ext_id', 'reach', 'saldo', 'since']);
    for (const v of ['12345678', '12-03-1985', '1.234,56']) assert.ok(!JSON.stringify(down.rows).includes(v), `${v} is withheld from the AI`);
    const seen = [];
    await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, { ...deps, scan: async (text) => { seen.push(text); return { entities: [] }; } });
    for (const v of ['06 12345678', '12-03-1985', '1.234,56']) assert.ok(seen.some((t) => t.includes(v)), `the guard reads ${v}`);
});

test('a trial maps the first page and writes nothing; personal columns stay a profile', async () => {
    const { draft, deps, calls } = toolWorld({ rows: [{ ext_id: 'a', email: 'x@example.test', amount: 'not a number' }, { ext_id: 'b', email: 'y@example.test', amount: 2 }, { email: 'z@example.test' }] });
    const answer = await read.runDataJobTool(draft, { sourceId: SOURCE_ID }, deps);
    assert.equal(answer.mode, 'trial');
    assert.equal(answer.trial.read, 3);
    assert.equal(answer.trial.rows, 1);
    assert.equal(answer.trial.rejected, 2);
    assert.deepEqual(answer.trial.rejects.map((r) => [r.field, r.code, r.reason]).sort(), [['amount', 'not_number', 'not a number'], ['ext_id', 'key_empty', 'the key is empty']],
        'each reason has the code the screen translates, beside its English');
    assert.ok(!JSON.stringify(answer).includes('@example.test'));
    assert.deepEqual([calls.persist.length, calls.runNow.length], [0, 0]);
});

test('a real load queues the source; status reads its runs; the run log lists load runs and derive jobs', async () => {
    const { draft, deps, calls } = toolWorld();
    const run = await read.runDataJobTool(draft, { sourceId: SOURCE_ID, mode: 'run' }, deps);
    assert.equal(run.jobId, 'j2');
    assert.deepEqual(calls.runNow, [SOURCE_ID]);
    const status = await read.runDataJobTool(draft, { sourceId: SOURCE_ID, status: true }, deps);
    assert.equal(status.runs[0].status, 'done');
    const log = await read.listDataRunsTool(draft, { tableId: RAW_ID }, deps);
    assert.equal(log.runs.length, 1);
    assert.deepEqual(log.jobs, []);
    deps.listRuns = async () => [{ jobId: 'j3', tableId: RAW_ID, status: 'failed', errorCode: 'connector_failed', error: 'connector fetch failed (404)' }];
    for (const out of [await read.runDataJobTool(draft, { sourceId: SOURCE_ID, status: true }, deps), await read.listDataRunsTool(draft, { tableId: RAW_ID }, deps)]) {
        assert.match(out.runs[0].problem, /does not exist/, 'a failed run says what went wrong as the sentence the owner reads, beside its code');
    }
});

test('saved connections are names only; a source without one answers that a connection is needed', async () => {
    const { draft, deps } = toolWorld({ connections: [] });
    const list = await read.listSavedConnections(draft, {}, deps);
    assert.deepEqual(list.connections, []);
    assert.match(list.note, /Settings → Connections/);
    const answer = await write.upsertSourceTool(draft, NEW_SOURCE, deps);
    assert.equal(answer.code, 'connection_required');
    assert.match(answer.error, /connection is needed/);
});

test('a source never carries a credential', async () => {
    const { draft, deps, calls } = toolWorld();
    const answer = await write.upsertSourceTool(draft, { ...NEW_SOURCE, connection: { ...NEW_SOURCE.connection, apiKey: 'secret-value' } }, deps);
    assert.match(answer.error, /does not take: apiKey/);
    assert.equal(calls.persist.length, 0);
});

test('a dry run saves nothing; a save adds the source and its raw table as a draft, with a rebase that applies it again', async () => {
    const { draft, deps, calls } = toolWorld();
    const dry = await write.upsertSourceTool(draft, { ...NEW_SOURCE, dryRun: true }, deps);
    assert.equal(dry.dryRun, true, JSON.stringify(dry));
    assert.equal(calls.persist.length, 0);
    const saved = await write.upsertSourceTool(draft, NEW_SOURCE, deps);
    assert.equal(saved.saved, true, JSON.stringify(saved));
    assert.match(saved.note, /draft/);
    const { next, rebase } = calls.persist[0];
    const source = next.connectors.find((c) => c.id === saved.source.id);
    assert.deepEqual(source.auth, { type: 'bearer', credentialProvider: 'example_crm' });
    assert.equal(next.tables.find((t) => t.id === source.load.target).layer, 'raw');
    // The rebase applies the same upsert to a newer model, with the same source id.
    const newer = rebase({ tables: [], connectors: [] });
    assert.deepEqual(newer.connectors.map((c) => c.id), [saved.source.id]);
});

test('removing a source names what still reads its table; otherwise it goes, queued runs cancelled, audited', async () => {
    const { draft, deps, calls } = toolWorld();
    // The reader is built the way the product stores it: canonical, and valid.
    const withReader = structuredClone(draft.dataModel);
    withReader.tables.push({ id: 'tbl_app001', key: 'orders', name: 'Orders', fields: [{ id: 'fld_rel001', key: 'contact', name: 'Contact', type: 'relation', relation: { table: RAW_ID } }] });
    const reader = canonicalizeDataModel(withReader).model;
    assert.deepEqual(validateDataModel(reader).errors ?? [], []);
    assert.equal(warehouseConfirmPrompt('app_remove_source', { sourceId: SOURCE_ID }, { ...draft, dataModel: reader }), null, 'no card for a removal the tool refuses');
    const refused = await write.removeSourceTool({ ...draft, dataModel: reader }, { sourceId: SOURCE_ID }, deps);
    assert.match(refused.error, /still read by field orders.contact/);
    assert.match(warehouseConfirmPrompt('app_remove_source', { sourceId: SOURCE_ID }, draft), /Nothing else in the app reads that table/);
    const removed = await write.removeSourceTool(draft, { sourceId: SOURCE_ID }, deps);
    assert.equal(removed.removed, true);
    assert.equal(calls.persist[0].next.tables.length, 0);
    assert.deepEqual(calls.cancel, [['app_wt', SOURCE_ID]]);
    assert.equal(calls.audit[0][0], 'studio_wh_source_removed');
});

test('the mapping, a removal and a real load wait for a person: held in the product, refused over MCP', () => {
    const { draft } = toolWorld();
    for (const name of ['app_upsert_source', 'app_remove_source', 'app_run_data_job']) assert.ok(CONFIRMABLE_TOOLS.has(name), name);
    assert.match(confirmationPrompt('app_remove_source', { sourceId: SOURCE_ID }, draft), /Remove source "Contacts" .* 12 row/);
    assert.match(confirmationPrompt('app_upsert_source', NEW_SOURCE, draft), /as a draft/);
    assert.match(confirmationPrompt('app_run_data_job', { sourceId: SOURCE_ID, mode: 'run' }, draft), /Load source "Contacts" now/);
    for (const free of [['app_upsert_source', { ...NEW_SOURCE, dryRun: true }], ['app_run_data_job', { sourceId: SOURCE_ID, mode: 'trial' }], ['app_run_data_job', { sourceId: SOURCE_ID, status: true }]]) {
        assert.equal(warehouseConfirmPrompt(free[0], free[1], draft), null, JSON.stringify(free));
        assert.equal(mcpConfirmRefusal(free[0], free[1], draft), null);
    }
    const mcp = mcpConfirmRefusal('app_remove_source', { sourceId: SOURCE_ID }, draft);
    assert.equal(mcp.code, 'needs_confirmation');
    assert.match(mcp.error, /confirms it in the App Studio editor/);
});

test('the card names where a source reads and the saved connection it signs in with, for a new and a changed source', () => {
    const { draft } = toolWorld();
    const added = confirmationPrompt('app_upsert_source', NEW_SOURCE, draft);
    assert.match(added, /"api\.example\.test"/);
    assert.match(added, /saved connection "example_crm"/);
    const moved = confirmationPrompt('app_upsert_source', { sourceId: SOURCE_ID, connection: { url: 'https://other.example.test/x', credentialProvider: 'example_crm' }, load: { strategy: 'full', key: ['ext_id'] } }, draft);
    assert.match(moved, /"other\.example\.test"/);
    assert.match(moved, /confirmation in the Sources tab again/);
    const mapped = confirmationPrompt('app_upsert_source', { sourceId: SOURCE_ID, load: { strategy: 'append', key: ['ext_id'] } }, draft);
    assert.match(mapped, /"api\.example\.test"/);
    assert.doesNotMatch(mapped, /again/);
});

test('the AI inspects or tries a source that signs in with the owner\'s connection only after the owner confirmed it', async () => {
    const { draft, deps, calls } = toolWorld({ confirmed: false });
    for (const [tool, args] of [[read.inspectSourceTool, { sourceId: SOURCE_ID }], [read.runDataJobTool, { sourceId: SOURCE_ID, mode: 'trial' }]]) {
        const answer = await tool(draft, args, deps);
        assert.equal(answer.code, 'needs_owner_confirmation');
        assert.match(answer.error, /"api\.example\.test".*"example_crm"/);
    }
    assert.equal(calls.reads, 0, 'nothing was read with the owner\'s connection');
    const owner = await read.inspectSourceTool(draft, { sourceId: SOURCE_ID }, deps, 'owner');
    assert.equal(owner.error, undefined, 'the owner\'s own wizard reads at once');
});

test('a file source changes its mapping without its connection; a part of its settings goes over the rest', async () => {
    const { draft, deps, calls } = toolWorld();
    const file = { name: 'Price list', kind: 'file', connection: { attachmentId: 'att_ok', format: 'csv', headerRow: 1, skipRows: 2 }, table: { key: 'prices_raw', fields: [{ key: 'sku', type: 'text' }] }, load: { strategy: 'full', key: ['sku'] } };
    const saved = await write.upsertSourceTool(draft, file, deps);
    const mapped = await write.upsertSourceTool(draft, { sourceId: saved.source.id, load: { strategy: 'append', key: ['sku'] } }, deps);
    assert.equal(mapped.saved, true, JSON.stringify(mapped));
    const skip = await write.upsertSourceTool(draft, { sourceId: saved.source.id, connection: { skipRows: 0 }, load: { strategy: 'append', key: ['sku'] } }, deps);
    assert.equal(skip.saved, true, JSON.stringify(skip));
    assert.deepEqual(calls.persist.at(-1).next.connectors.find((c) => c.id === saved.source.id).file, { attachmentId: 'att_ok', format: 'csv', headerRow: 1, skipRows: 0 });
});

test('a file source is named by the name it was uploaded with, never by the id of the stored file', async () => {
    const { originOf, whereItReads } = require('./sourceOrigin.mts');
    const { draft, deps, calls } = toolWorld();
    const file = { name: 'Orders', kind: 'file', connection: { attachmentId: 'att_ok', fileName: 'orders-2026.csv', format: 'csv' }, table: { key: 'orders_raw', fields: [{ key: 'sku', type: 'text' }] }, load: { strategy: 'full', key: ['sku'] } };
    const saved = await write.upsertSourceTool(draft, file, deps);
    assert.equal(saved.saved, true, JSON.stringify(saved));
    const source = calls.persist.at(-1).next.connectors.find((c) => c.id === saved.source.id);
    assert.equal(originOf(source).file, 'orders-2026.csv');
    assert.match(whereItReads('file', source), /"orders-2026\.csv"/);
    assert.doesNotMatch(whereItReads('file', { file: { attachmentId: 'att_ok' } }), /att_ok/, 'a source saved before names kept none');
});

test('a measure on a raw table, by id or by key, is a reader too', () => {
    const { draft } = toolWorld();
    const { readersOf } = require('./dataModelView.mts');
    assert.deepEqual(readersOf({ ...draft.dataModel, measures: [{ id: 'm1', key: 'total', table: 'contacts_raw' }] }, RAW_ID), ['measure total']);
    assert.deepEqual(readersOf(draft.dataModel, RAW_ID, [{ id: 'ds1', name: 'By city', descriptor: { tableId: RAW_ID } }]), ['dataset By city']);
});

test('the Sources panel\'s "Used by" names a measure and a screen whose part reads the raw table, by their names', () => {
    const { draft } = toolWorld();
    const { usedByOf } = require('./dataModelView.mts');
    const model = { ...draft.dataModel, measures: [{ id: 'm1', key: 'total', name: 'Total', table: 'contacts_raw' }] };
    const definition = { screens: [
        { id: 'scr_a', name: 'Pipeline', sections: [{ children: [{ type: 'data_grid', binding: { kind: 'records', tableId: RAW_ID } }] }] },
        { id: 'scr_b', name: 'Other', sections: [{ children: [{ type: 'data_grid', binding: { kind: 'records', tableId: 'tbl_other' } }] }] },
    ] };
    assert.deepEqual(usedByOf(model, RAW_ID, definition), [{ kind: 'measure', name: 'Total' }, { kind: 'screen', name: 'Pipeline' }]);
    assert.deepEqual(usedByOf(draft.dataModel, RAW_ID), [], 'without a draft only the model is read');
});

test('app_get_data_model: an overview by layer, and one object in full without a source\'s address', () => {
    const { draft } = toolWorld();
    const overview = dataModelView(draft, { view: 'overview' });
    assert.deepEqual(overview.rawTables.map((t) => [t.id, t.rows]), [[RAW_ID, 12]]);
    assert.deepEqual(overview.sources.map((s) => s.id), [SOURCE_ID]);
    assert.deepEqual(overview.appTables, []);
    const one = dataModelView(draft, { view: 'object', object: 'contacts_raw' });
    assert.equal(one.type, 'raw table');
    assert.deepEqual(one.loadedBy, [SOURCE_ID]);
    const source = dataModelView(draft, { view: 'object', object: SOURCE_ID });
    assert.ok(!JSON.stringify(source).includes('api.example.test') && !JSON.stringify(source).includes('example_crm'));
    assert.match(dataModelView(draft, { view: 'object', object: 'nope' }).error, /No table, source or measure/);
});

test('app_get_data_model: a model table in full names how many steps it has and their kinds, never what a step compares with', () => {
    const { draft } = toolWorld();
    const steps = [{ from: RAW_ID }, { filter: { filters: [{ field: 'email', op: 'eq', value: 'anna@example.test' }] } }, { derive: { big: 'amount * 10' } }];
    const model = { ...draft.dataModel, tables: [...draft.dataModel.tables, { id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model', recipe: { steps, refresh: 'manual' }, fields: [] }] };
    const one = dataModelView({ ...draft, dataModel: model }, { view: 'object', object: 'tbl_mod001' });
    assert.deepEqual(one.recipe.steps.map((s) => s.kind), ['from', 'filter', 'derive']);
    assert.deepEqual(one.recipe.steps.map((s) => s.step), [1, 2, 3]);
    assert.equal(one.recipe.refresh, 'manual');
    assert.match(one.recipe.note, /app_propose_column \{ tableId: "tbl_mod001", upTo/);
    assert.ok(!JSON.stringify(one).includes('anna@example.test'), 'a value a step compares with stays out');
    assert.equal(dataModelView(draft, { view: 'object', object: 'contacts_raw' }).recipe, undefined);
});

test('a file source names a file of the app: its settings go on the file block; a file that is not there is refused', async () => {
    const { draft, deps, calls } = toolWorld();
    const file = { name: 'Price list', kind: 'file', connection: { attachmentId: 'att_ok', format: 'csv', headerRow: 1, skipRows: 2 }, table: { key: 'prices_raw', fields: [{ key: 'sku', type: 'text' }] }, load: { strategy: 'full', key: ['sku'], deletes: 'tombstoneField', tombstone: { field: 'removed' } } };
    const saved = await write.upsertSourceTool(draft, file, deps);
    assert.equal(saved.saved, true, JSON.stringify(saved));
    const source = calls.persist[0].next.connectors.find((c) => c.id === saved.source.id);
    assert.deepEqual(source.file, { attachmentId: 'att_ok', format: 'csv', headerRow: 1, skipRows: 2 });
    const fresh = toolWorld();
    const missing = await write.upsertSourceTool(fresh.draft, { ...file, connection: { ...file.connection, attachmentId: 'att_gone' } }, fresh.deps);
    assert.equal(missing.code, 'file_required');
});
