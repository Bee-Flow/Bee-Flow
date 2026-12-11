// @typecheck
/**
 * App Studio builder tools — the DATA side: tables, roles, seed rows,
 * datasets, and the read/query tools over them. See the section comment
 * below for the draftWrap fields these mutate.
 */

'use strict';

const { MAX_SEED_RECORDS } = require('./schemas');
const { AGG_FNS } = require('../dataModel');
const { parseQueryArgs, shapeTableRow, pageDatasetRows, maskedDatasetPage, pageMeta, queryFailure, MAX_QUERY_LIMIT } = require('./queryDataArgs');
const { expandAlias } = require('../validate/relationReadChecks.mts');
const { persistDraft } = require('./persistence');
const { isDatatableBacked } = require('../datatableSource');
const { linkedTableRefusal, rowCountsById, findModelTable, tableIdHint, persistDataModel, dataModelPersistError } = require('./dataToolsShared');
const { mergeTableOp, applyUpsertTable, findTableRefs, applyRemoveTable, applySetRoles } = require('./dataToolsTables');
const { validateDatasetParams, DATASET_PARAM_TYPES, datasetParamNames, datasetEntry } = require('../datasetParams.mts');
// Reads are graded for the person the turn runs for (a builder of the app: their own grade).
const { readerOf, readModelOf, loadedTableRefusal } = require('./builderTurnRights.mts');

// ── Data engine (per-app database) ──────────────────────────────────
//
// These tools mutate the SECOND draft the route hangs on the draftWrap: the
// data model (draftWrap.dataModel / .dataModelVersion / .rowCounts /
// .datasetIds). Model writes go through persistDataModel (the saveDataModel
// CAS seam, rebase-once on conflict); row writes go through
// actionExecutor.writeRecord — THE record-write choke point (RLS + quotas).

/**
 * app_seed_records with matchOn: the rows go through the upsert by key (actionExecutor/upsertByKey.mts),
 * so a row whose key the table holds is updated instead of added twice.
 * @param {Record<string, any>} draftWrap
 * @param {{ app: any, model: any, table: any, records: Record<string, unknown>[], keyFields: unknown[], viewer: { id: string, role: string } }} input
 */
async function seedByKey(draftWrap, { app, model, table, records, keyFields, viewer }) {
    const known = new Set((table.fields || []).map((/** @type {{ key: string }} */ f) => f.key));
    const unknown = keyFields.filter((k) => !known.has(k));
    if (unknown.length) return { error: `matchOn names fields "${unknown.join('", "')}" that "${table.key}" does not have.`, _fixHint: 'Use field keys of the table.' };
    const { upsertRowsByKey } = require('../actionExecutor/upsertByKey.mts');
    try {
        const r = await upsertRowsByKey(app, model, table, records, { keyFields: keyFields.map(String), viewer });
        const counts = { ...(draftWrap.rowCounts || {}) };
        counts[table.id] = Math.max(0, parseInt(counts[table.id], 10) || 0) + r.inserted.length;
        draftWrap.rowCounts = counts;
        return { inserted: r.inserted.length, ids: r.inserted, updated: r.updated, unchanged: r.unchanged, skippedWithoutKey: r.emptyKeys, folded: r.folded, tableId: table.id, rowCount: counts[table.id] };
    } catch (e) {
        const err = /** @type {Error & { code?: string }} */ (e);
        return { error: err.message, ...(err.code ? { code: err.code } : {}) };
    }
}

async function applySeedRecords(draftWrap, args) {
    const records = Array.isArray(args?.records) ? args.records : null;
    if (!records || !records.length) return { error: 'records must be a non-empty array of row objects (1–25).' };
    if (records.length > MAX_SEED_RECORDS) {
        return { error: `records: max ${MAX_SEED_RECORDS} rows per call — split the seeding into more calls.` };
    }
    const model = draftWrap.dataModel;
    const table = findModelTable(model, args?.tableId);
    if (!table) {
        return {
            error: `Unknown tableId ${JSON.stringify(args?.tableId)}.`,
            _fixHint: `${tableIdHint(model)} Use the tbl_… id from app_upsert_table's result or the draft state's data block.`,
        };
    }
    // THE guard that protects the real table: on a readwrite link these rows
    // would land in Nextcloud; on a read link every row fails with a 403.
    if (isDatatableBacked(table)) return linkedTableRefusal(table, 'seed');
    if (!draftWrap.appId) {
        const created = await persistDraft(draftWrap);
        if (created.error) return created;
    }
    const studioAppStore = require('../../stores/studioAppStore');
    let app = null;
    try { app = await studioAppStore.getStudioApp(draftWrap.appId); } catch (e) {
        return { error: `Could not load the app: ${/** @type {Error} */ (e).message}` };
    }
    if (!app) return { error: 'This app no longer exists — it may have been deleted in another tab.' };

    const viewer = { id: readerOf(draftWrap), role: 'owner' };
    if (Array.isArray(args?.matchOn) && args.matchOn.length) return seedByKey(draftWrap, { app, model, table, records, keyFields: args.matchOn, viewer });
    const { writeRecord } = require('../actionExecutor');
    const ids = [];
    const failed = [];
    for (const [i, rec] of records.entries()) {
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
            failed.push({ index: i, error: 'each record must be an object of { fieldKey: value }' });
            continue;
        }
        try {
            const { id } = await writeRecord(app, model, table, rec, { viewer });
            ids.push(id);
        } catch (e) {
            failed.push({ index: i, error: /** @type {Error} */ (e).message, ...(e.code ? { code: e.code } : {}) });
            if (e.code === 'quota_exceeded') {
                // Every remaining row would hit the same wall — stop here.
                if (i < records.length - 1) failed.push({ index: i + 1, error: `rows ${i + 1}–${records.length - 1} skipped after the quota error` });
                break;
            }
        }
    }
    if (ids.length) {
        const counts = { ...(draftWrap.rowCounts || {}) };
        counts[table.id] = Math.max(0, parseInt(counts[table.id], 10) || 0) + ids.length;
        draftWrap.rowCounts = counts;
    }
    if (!ids.length) {
        return {
            error: `All ${records.length} row(s) failed to insert.`,
            failed,
            _fixHint: `Field keys must exist on "${table.key}" (${(table.fields || []).map((f) => f.key).join(', ')}); system columns are filled automatically. Fix the rows and resend.`,
        };
    }
    const result = {
        inserted: ids.length,
        ids,
        tableId: table.id,
        rowCount: draftWrap.rowCounts[table.id],
    };
    if (failed.length) {
        result.failed = failed;
        result._hints = [`${failed.length} row(s) failed — fix and resend ONLY those rows (max ${MAX_SEED_RECORDS}/call).`];
    }
    return result;
}

/** Why a dataset descriptor cannot be saved as it is (a tool result), or null. */
function descriptorRefusal(descriptor) {
    if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) {
        return { error: 'descriptor must be an object { groupBy?, aggregates, filters? }.' };
    }
    if (!Array.isArray(descriptor.aggregates) || !descriptor.aggregates.length) {
        return { error: 'descriptor.aggregates must be a non-empty array of { fn, field?, as }.', _fixHint: `Aggregate fns: ${AGG_FNS.join(', ')}; count needs no field.` };
    }
    const paramErrors = validateDatasetParams(descriptor);
    if (paramErrors.length) {
        return {
            error: `descriptor.params: ${paramErrors.join(' ')}`,
            _fixHint: `params: [{ name, type?: ${DATASET_PARAM_TYPES.join('|')}, default?, label? }]; a filter takes one as its value: { param: "<name>" }.`,
        };
    }
    return null;
}

/**
 * Why a dataset may not be saved over `table` with `descriptor`, or null: a linked table, a raw
 * table (its rows would reach the model without the person mask), a bad descriptor, or one that
 * reads what the person may not read unmasked.
 * @param {any} draftWrap
 * @param {any} model
 * @param {any} table
 * @param {any} descriptor
 */
async function datasetTableRefusal(draftWrap, model, table, descriptor) {
    if (isDatatableBacked(table)) return linkedTableRefusal(table, 'dataset');
    return aiRowGate().layerRowsRefusal(table)
        || descriptorRefusal(descriptor)
        || await maskedGuard().descriptorReadRefusal(draftWrap, model, table, descriptor);
}

async function applyUpsertDataset(draftWrap, args) {
    // A measure query as the descriptor: saved when it compiles, previewed through the measure read.
    if (args && args.descriptor && args.descriptor.kind === 'measures') return require('./measureDatasetTool.mts').applyUpsertMeasureDataset(draftWrap, args);
    const model = draftWrap.dataModel;
    const table = findModelTable(model, args?.tableId);
    if (!table) {
        return { error: `Unknown tableId ${JSON.stringify(args?.tableId)}.`, _fixHint: `${tableIdHint(model)} Datasets aggregate ONE existing table.` };
    }
    const descriptor = args?.descriptor;
    const refused = await datasetTableRefusal(draftWrap, model, table, descriptor);
    if (refused) return refused;
    if (!draftWrap.appId) {
        const created = await persistDraft(draftWrap);
        if (created.error) return created;
    }
    const studioAppDataStore = require('../../stores/studioAppDataStore');
    const studioAppStore = require('../../stores/studioAppStore');
    const datasetCache = require('../datasetCache');

    const name = (typeof args?.name === 'string' && args.name.trim()) ? args.name.trim() : null;
    const ttl = Number.isFinite(args?.cacheTtlSeconds) ? args.cacheTtlSeconds : undefined;
    let row = null;
    let created = false;
    try {
        if (args?.datasetId) {
            row = await studioAppDataStore.updateDataset(args.datasetId, draftWrap.appId, draftWrap.userId, {
                ...(name ? { name } : {}),
                tableId: table.id,
                descriptor,
                ...(ttl !== undefined ? { cacheTtlSeconds: ttl } : {}),
            });
            if (!row) {
                const known = (draftWrap.datasetIds || []).map((d) => (d && d.id) || d).filter(Boolean);
                return { error: `Unknown datasetId ${JSON.stringify(args.datasetId)}.`, _fixHint: `Known datasets: ${known.join(', ') || '(none)'} — omit datasetId to create a new one.` };
            }
        } else {
            if (!name) return { error: 'name is required when creating a dataset.' };
            row = await studioAppDataStore.createDataset(draftWrap.appId, draftWrap.userId, {
                name, tableId: table.id, descriptor,
                ...(ttl !== undefined ? { cacheTtlSeconds: ttl } : {}),
            });
            created = true;
        }
    } catch (e) {
        return { error: `Could not save the dataset: ${/** @type {Error} */ (e).message}` };
    }

    let app = null;
    try { app = await studioAppStore.getStudioApp(draftWrap.appId); } catch (_) { app = null; }
    if (!app) return { error: 'This app no longer exists — it may have been deleted in another tab.' };

    // Implicit dry-run: execute once as the owner so the preview grounds the
    // model (and a bad descriptor surfaces NOW, not at render time).
    try {
        const out = await datasetCache.runDataset(app, model, row, { id: readerOf(draftWrap), role: 'owner' }, { refresh: true });
        const rows = Array.isArray(out.rows) ? out.rows : [];
        const list = Array.isArray(draftWrap.datasetIds) ? [...draftWrap.datasetIds] : [];
        const paramNames = datasetParamNames(row);
        const entry = datasetEntry(row);
        const idx = list.findIndex((d) => ((d && d.id) || d) === row.id);
        if (idx >= 0) list[idx] = entry; else list.push(entry);
        draftWrap.datasetIds = list;
        return {
            datasetId: row.id,
            name: row.name,
            tableId: table.id,
            // The preview ran with each parameter's default (or without its clause).
            ...(paramNames ? { params: paramNames } : {}),
            preview: rows.slice(0, 10),
            rowCount: rows.length,
            ...(out.truncated ? { truncated: true } : {}),
        };
    } catch (e) {
        if (created) {
            try { await studioAppDataStore.deleteDataset(row.id, draftWrap.appId, draftWrap.userId); } catch (err) { bestEffort('appStudio/builderTools/dataTools:applyUpsertDataset', err); /* best-effort */ }
        }
        return {
            error: `The dataset descriptor did not compile: ${/** @type {Error} */ (e).message}`,
            _fixHint: `groupBy/aggregate/filter fields must be field keys on "${table.key}" (${(table.fields || []).map((f) => f.key).join(', ')}); fns: ${AGG_FNS.join(', ')}.${created ? ' The dataset was NOT saved — fix the descriptor and call again.' : ' The dataset kept the new descriptor — fix it with another app_upsert_dataset call.'}`,
        };
    }
}

function applyGetDataModel(draftWrap, args) {
    // An overview by layer or one object (warehouse/dataModelView.mts): a model with raw tables
    // and sources grows past what one answer should hold.
    const view = args && typeof args === 'object' ? /** @type {Record<string, unknown>} */ (args).view : undefined;
    if (view === 'overview' || view === 'object') return require('../warehouse/dataModelView.mts').dataModelView(draftWrap, /** @type {Record<string, unknown>} */ (args));
    const { renderDataBlock } = require('../builderPrompt');
    return {
        data: renderDataBlock(draftWrap.dataModel ?? null, draftWrap.datasetIds, draftWrap.rowCounts, draftWrap.linkedTables || null, { fieldIds: true }),
        modelVersion: draftWrap.dataModelVersion ?? 0,
    };
}

// app_list_connectors — the SAFE projection of the app's owner-authored external
// connectors (never fixedArgs / url / credentials). Read-only. The AI WIRES
// existing connectors into {kind:'connector'} bindings; it never authors them.
function applyListConnectors(draftWrap) {
    const connectors = require('../connectors');
    // The builder's own list names the sources too (a source is shown as a connector is).
    const list = connectors.listConnectors(draftWrap.dataModel ?? null, { sources: true });
    return {
        connectors: list,
        note: list.length
            ? "Bind one into a component's data prop with { kind:\"connector\", connectorId, params? }. You wire existing connectors — the owner authors credentials in the Connectors tab. A mailbox connector can also read its mail's attached spreadsheets into a table: app_set_mailbox_import."
            : 'No connectors yet — the app owner adds them in the Connectors tab. The one kind you can create is a mailbox that reads attached spreadsheets into a table (app_set_mailbox_import, owner only).',
    };
}

/** @returns {typeof import('../warehouse/aiRowGate.mts')} */
const aiRowGate = () => require('../warehouse/aiRowGate.mts');
/** @returns {typeof import('../warehouse/maskedReadGuard.mts')} */
const maskedGuard = () => require('../warehouse/maskedReadGuard.mts');

/**
 * app_query_data on a saved dataset: a page of its own aggregation, masked as its table's rows
 * are. Filter, sort and the other row options belong to a table read.
 * @param {any} draftWrap
 * @param {any} app
 * @param {any} model
 * @param {any} parsed  parseQueryArgs' answer
 */
async function queryDataset(draftWrap, app, model, parsed) {
    const { filter, sort, orderBy, match, search, expand, fields } = parsed;
    if (filter || sort || orderBy || match || search || expand || fields) {
        return { error: 'filter and sort apply to raw table rows (tableId); a saved dataset returns its own aggregation.', _fixHint: 'Page through a dataset with cursor, or query its source table with tableId.' };
    }
    const studioAppDataStore = require('../../stores/studioAppDataStore');
    const ds = await studioAppDataStore.getDataset(parsed.datasetId, draftWrap.appId, draftWrap.userId);
    if (!ds) return unknownDataset(draftWrap, parsed.datasetId);
    const { dsTable, descriptor } = datasetTableOf(model, ds);
    const refused = aiRowGate().layerRowsRefusal(dsTable) || await maskedGuard().descriptorReadRefusal(draftWrap, model, dsTable, descriptor);
    if (refused) return refused;
    const datasetCache = require('../datasetCache');
    const out = await datasetCache.runDataset(app, readModelOf(draftWrap), ds, { id: readerOf(draftWrap), role: 'owner' }, { params: parsed.params });
    const page = pageDatasetRows(Array.isArray(out.rows) ? out.rows : [], parsed.cursor, parsed.limit);
    return { ...await maskedDatasetPage(draftWrap, dsTable, descriptor ?? null, page), ...pageMeta({}, parsed) };
}

/**
 * The refusal for a datasetId the app does not have, with the ones it does.
 * @param {any} draftWrap
 * @param {unknown} datasetId
 */
function unknownDataset(draftWrap, datasetId) {
    const known = (draftWrap.datasetIds || []).map((d) => (d && d.id) || d).filter(Boolean);
    return { error: `Unknown datasetId ${JSON.stringify(datasetId)}.`, _fixHint: `Known datasets: ${known.join(', ') || '(none)'}.` };
}

/**
 * The model table a saved dataset reads, and its descriptor.
 * @param {any} model
 * @param {unknown} ds
 */
function datasetTableOf(model, ds) {
    const dsRef = /** @type {{ tableId?: string, tableKey?: string, descriptor?: { tableId?: string, tableKey?: string } }} */ (ds);
    const dsTable = aiRowGate().modelTableOf(model, dsRef.tableId || dsRef.tableKey || dsRef.descriptor?.tableId || dsRef.descriptor?.tableKey);
    return { dsTable, descriptor: dsRef.descriptor };
}

async function applyQueryData(draftWrap, args) {
    const model = draftWrap.dataModel;
    if (!draftWrap.appId || !model || !Array.isArray(model.tables) || !model.tables.length) {
        return { error: 'The app has no data tables yet — create one with app_upsert_table and seed it first.' };
    }
    const parsed = parseQueryArgs(args);
    if (parsed.error) return { ...parsed, ...(parsed._fixHint ? {} : { _fixHint: tableIdHint(model) }) };
    const { tableId, datasetId, limit, filter, sort, orderBy, cursor, match, search, total, expand, fields } = parsed;
    const studioAppStore = require('../../stores/studioAppStore');
    let app = null;
    try { app = await studioAppStore.getStudioApp(draftWrap.appId); } catch (_) { app = null; }
    if (!app) return { error: 'This app no longer exists — it may have been deleted in another tab.' };

    let linked = false;
    try {
        if (datasetId) return await queryDataset(draftWrap, app, model, parsed);
        const table = findModelTable(model, tableId);
        if (!table) {
            return { error: `Unknown tableId ${JSON.stringify(tableId)}.`, _fixHint: tableIdHint(model) };
        }
        const loaded = loadedTableRefusal(draftWrap, table.id);
        if (loaded) return loaded;
        // A raw table's rows reach the model masked and capped (warehouse/aiDataPayload.mts):
        // the read asks for no more rows than the cap.
        const layer = aiRowGate().isLayerTable(table);
        const { aiRowCap, tableRowsForAi, payloadNote } = require('../warehouse/aiDataPayload.mts');
        // A relation reaches another table: never into a raw one, and without the person columns
        // of an app table it expands (warehouse/relationReadGuard.mts).
        const relationGuard = require('../warehouse/relationReadGuard.mts');
        const relationRefusal = relationGuard.relationReadRefusal(model, table, { expand, filter, sort, orderBy });
        const notRead = relationRefusal || await maskedGuard().tableReadRefusal(draftWrap, model, table, { filter, sort, orderBy, search });
        if (notRead) return notRead;
        const cap = layer ? aiRowCap() : 0;
        // One read path for both kinds of table: the app runtime's own runner
        // (access filter, owner-scoped handle, keyset cursor). A linked table's
        // rows live in a Studio table, read grade-checked and stale-while-serve.
        linked = isDatatableBacked(table);
        const dataReadRunner = require('../dataReadRunner');
        const ctx = {
            app,
            ownerScope: app.userId,
            viewerId: readerOf(draftWrap),
            role: 'owner',
            viewer: { id: readerOf(draftWrap), role: 'owner' },
            model: readModelOf(draftWrap),
        };
        const read = cap > 0 && (!limit || limit > cap) ? cap : limit;
        const out = await dataReadRunner.runRecordList(ctx, table, { filters: filter, sort, orderBy, match, search, cursor, limit: read, ...(total ? { total: true } : {}), ...(expand ? { expand } : {}), ...(fields ? { fields } : {}) });
        const expanded = (expand || []).map((e) => expandAlias(/** @type {Record<string, unknown>} */ (e && typeof e === 'object' ? e : {}))).filter(Boolean);
        const shaped = (Array.isArray(out.records) ? out.records : []).map((r) => shapeTableRow(r, table, expanded));
        const masked = relationGuard.maskExpanded(model, table, expand, shaped, (e) => expandAlias(e));
        const payload = await tableRowsForAi(draftWrap, table, masked.rows);
        const rows = payload.rows;
        const note = [payloadNote(payload), masked.hidden.length ? `Personal columns of an expanded table are left out: ${masked.hidden.join(', ')}.` : null].filter(Boolean).join(' ') || null;
        return {
            rows,
            rowCount: rows.length,
            ...(payload.personalColumns ? { personalColumns: payload.personalColumns } : {}),
            ...(note ? { _privacyNote: note } : {}),
            ...(typeof out.total === 'number' ? { totalRows: out.total } : {}),
            ...pageMeta({ more: !!out.nextCursor, nextCursor: out.nextCursor }, parsed),
            ...(linked ? { linked: true } : {}),
            ...(out.notes ? { notes: out.notes } : {}),
        };
    } catch (e) {
        return queryFailure(e, { appId: draftWrap.appId, linked, read: { filter, search, sort, orderBy } });
    }
}

const { applyListDocuments } = require('./documentListTool');
const { bestEffort } = require('../../utils/bestEffort');

module.exports = {
    applyListDocuments,
    persistDataModel,
    dataModelPersistError,
    applyUpsertTable,
    applyRemoveTable,
    applySetRoles,
    applySeedRecords,
    applyUpsertDataset,
    applyGetDataModel,
    applyListConnectors,
    applyQueryData,
    // internals re-exported through ../builderTools.js _test (rowCountsById is
    // also the template installer's counts normalizer)
    mergeTableOp,
    findTableRefs,
    rowCountsById,
    linkedTableRefusal,
    MAX_QUERY_LIMIT,
};

/** @typedef {import('../builderTools').BuilderDraft} BuilderDraft */

/** @typedef {import('../builderTools').ToolArgs} ToolArgs */

/** @typedef {import('../builderTools').ToolResult} ToolResult */

/** @typedef {{ id: string, key: string, name?: string, type: string, required?: boolean, unique?: boolean, subtype?: string, default?: unknown, options?: unknown[], relation?: { table: string, tableId?: string, displayField?: string, many?: unknown, onDelete?: unknown }, computed?: { expr: string, type?: string, stored?: boolean }, validation?: unknown, dynamicDefault?: unknown, format?: unknown, display?: unknown, access?: { read?: string[], write?: string[] }, lookup?: unknown, rollup?: unknown, indexed?: unknown, fulltext?: unknown, description?: unknown }} DataField */

/** @typedef {{ id: string, key: string, name?: string, icon?: string|null, fields?: DataField[], access?: { default?: string, roles?: Record<string, Record<string, string|boolean>>, rowFilters?: Record<string, string> }, source?: { kind?: string, mode?: string, datatableId?: string }, indexes?: unknown }} DataTable */

/** @typedef {{ id: string, name?: string, kind?: string, params?: Array<{ key?: string }>, sync?: import('../connectorSync').SyncBlock }} DataConnector */

/** @typedef {{ modelVersion?: number, connectors?: DataConnector[], tables?: DataTable[], roles?: Array<{ key: string, label: string }>, roleMapping?: { default?: string, byGroup?: Record<string, string> }, directory?: { orgMembers: boolean } }} DataModel */

/** @typedef {{ id: string, props?: unknown, children?: RefNode[] }} RefNode */

/** @typedef {{ error?: string, _fixHint?: string, model?: DataModel, table?: DataTable, hints?: string[] }} TableMerge */

/** @typedef {{ ok?: boolean, version?: number, model?: DataModel, invalid?: boolean, errors?: string[], error?: string }} DataModelPersisted */
