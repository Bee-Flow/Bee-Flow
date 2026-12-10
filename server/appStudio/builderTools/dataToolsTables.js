// @typecheck
const { DATA_LIMITS, KEY_RE: DATA_KEY_RE, SYSTEM_COLUMNS, newTableId, canonicalizeDataModel, validateDataModel, migrationPlan, unknownIndexRefs } = require('../dataModel');
const { summariseMigration } = require('../../stores/studioAppData/migrationPreview.mts');
const { isDatatableBacked } = require('../datatableSource');
const { keyFromTitle } = require('../../core/dataEngine/sources/mirror/keys');
const { pickClosestId, linkedTableRefusal, currentDataModel, findModelTable, tableIdHint, persistDataModel, dataModelPersistError } = require('./dataToolsShared');
const { findTableRefs, applyRemoveTable, applySetRoles } = require('./dataToolsRoles');
const { normaliseFieldSpec, checkFieldSpec, priorField, buildField } = require('./dataToolsFields');
const { conversionCheck, readTimeHint, staleIndexHint, droppedFieldsHint, deriveHint } = require('./dataToolsTableHints');

/**
 * The table a call evolves (by tableId), or null for a create. A create may
 * not carry a `source`: a model that learned that shape must not point an app
 * at a guessed tbl_ id; the link tool resolves by name and checks the grade.
 * A LINKED table's fields are the source's: name/icon/access may change, a
 * differing field list is refused rather than drifting the copy.
 * @returns {{ existing: any } | { refusal: import('./dataTools').TableMerge }}
 */
function existingTableOf(model, args, tables) {
    let existing = null;
    if (args.tableId !== undefined && args.tableId !== null) {
        existing = tables.find((t) => t.id === args.tableId) || null;
        if (!existing) {
            const suggestion = pickClosestId(args.tableId, tables.map((t) => t.id));
            return { refusal: {
                error: `Unknown tableId ${JSON.stringify(args.tableId)}.${suggestion ? ` Did you mean "${suggestion}"?` : ''}`,
                _fixHint: `${tableIdHint(model)} Omit tableId to create a new table.`,
            } };
        }
    }
    if (!existing && args.source !== undefined) {
        return { refusal: {
            error: 'app_upsert_table creates the app\'s OWN tables — to bring in a table that already exists in Studio (a Nextcloud mirror, an org table) call app_link_datatable.',
            _fixHint: 'app_link_datatable { name:"<the table\'s title>" } — it returns the tbl_ id and field keys to bind.',
        } };
    }
    if (args.fieldsMode === 'merge' && existing && isDatatableBacked(existing)) {
        return { refusal: linkedTableRefusal(existing, 'fields') };
    }
    if (existing && isDatatableBacked(existing) && Array.isArray(args.fields)) {
        const sig = (fs) => (fs || []).map((f) => `${f && f.key}:${f && f.type}`).sort().join('|');
        if (sig(args.fields) !== sig(existing.fields)) return { refusal: linkedTableRefusal(existing, 'fields') };
    }
    return { existing };
}

/**
 * The table's key: the given one, the existing one, or for a create that names
 * the table but not its key, the name slugged (the derivation the Nextcloud
 * mirror uses for column titles). Measured 2026-09-13: the prompt teaches
 * {name, fields}; a small model does not add a key it was never shown, and
 * "key is required" cost a round for a value the server can spell itself.
 * @returns {{ key: string } | { refusal: import('./dataTools').TableMerge }}
 */
function tableKeyOf(args, existing, tables, hints) {
    let key = existing ? existing.key : null;
    if (args.key !== undefined && args.key !== null) {
        if (typeof args.key !== 'string' || !DATA_KEY_RE.test(args.key)) { // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- DATA_KEY_RE is an anchored key pattern without nested quantifiers
            return { refusal: { error: `key ${JSON.stringify(args.key)} must be lowercase snake_case starting with a letter (max 63 chars), e.g. "tasks".` } };
        }
        key = args.key;
    }
    if (!key && !existing && typeof args.name === 'string' && args.name.trim()) {
        key = keyFromTitle(args.name, 0, new Set(tables.map((t) => t.key)));
        hints.push(`key derived from name: ${JSON.stringify(args.name)} → ${key}.`);
    }
    if (!key) return { refusal: { error: 'key is required when creating a table (lowercase snake_case, e.g. "tasks") — or give the table a name and the key is derived from it.' } };
    const holder = tables.find((t) => t !== existing && t.key === key);
    if (holder) {
        return { refusal: {
            error: `A table with key "${key}" already exists (${holder.id}).`,
            _fixHint: 'Pass its tableId to evolve that table, or pick a different key.',
        } };
    }
    return { key };
}

/** @returns {{ rawFields: any[] } | { refusal: import('./dataTools').TableMerge }} */
function rawFieldsOf(args, existing) {
    const linkedEdit = existing && isDatatableBacked(existing);
    const rawFields = Array.isArray(args.fields) ? args.fields : (linkedEdit ? existing.fields : null);
    if (!rawFields || !rawFields.length) {
        return { refusal: { error: 'fields must be a non-empty array of { key, type, … } — the table\'s COMPLETE field list.' } };
    }
    if (rawFields.length > DATA_LIMITS.MAX_FIELDS_PER_TABLE) {
        return { refusal: { error: `fields: max ${DATA_LIMITS.MAX_FIELDS_PER_TABLE} fields per table.` } };
    }
    return { rawFields };
}

/**
 * One entry of fields[]: checked, matched to the field it evolves, built, and
 * its type change checked. Pushes its hints. A NOT NULL column cannot be ADDed
 * to a populated table without a default (DDL v1): the column lands nullable,
 * so the hint teaches instead of surprising.
 * @returns {{ field: any } | { refusal: import('./dataTools').TableMerge }}
 */
function mergeOneField(given, i, run) {
    const at = `fields[${i}]`;
    if (!given || typeof given !== 'object' || Array.isArray(given)) {
        return { refusal: { error: `${at} must be an object { key, type, … }.` } };
    }
    const checked = checkFieldSpec(normaliseFieldSpec(given, i, run.seenKeys, run.derivedFieldKeys), at, run.seenKeys);
    if (checked.error) return { refusal: checked };
    const raw = checked.spec;
    const prior = priorField(raw, at, run.lookup);
    if (prior.error) return { refusal: prior };
    const old = prior.old;
    const built = buildField(raw, old, at, run.model);
    if (built.error) return { refusal: built };
    const field = built.field;
    const conversion = conversionCheck(old, field, run.rowCount);
    if (conversion.error) return { refusal: conversion };
    if (conversion.hint) run.hints.push(conversion.hint);
    if (field.required && (field.default === undefined || field.default === null)
        && !old && run.existing && run.rowCount > 0) {
        run.hints.push(`Field "${field.key}" is required with no default on a table holding ${run.rowCount} row(s) — the ${run.rowCount} existing row(s) keep it empty and only NEW writes enforce it. Give it a default to backfill.`);
    }
    return { field };
}

/**
 * @returns {{ fields: any[], derivedFieldKeys: string[] } | { refusal: import('./dataTools').TableMerge }} Fields in call order.
 */
function mergeFields(model, rawFields, existing, { tableId, rowCount, oldFields, hints }) {
    const run = {
        model, existing, rowCount, hints, seenKeys: new Set(), derivedFieldKeys: [],
        lookup: { byId: new Map(oldFields.map((f) => [f.id, f])), byKey: new Map(oldFields.map((f) => [f.key, f])), oldFields, tableId },
    };
    const fields = [];
    for (const [i, given] of rawFields.entries()) {
        const one = mergeOneField(given, i, run);
        if ('refusal' in one) return one;
        fields.push(one.field);
    }
    return { fields, derivedFieldKeys: run.derivedFieldKeys };
}

/**
 * Evolve named fields in place and append new ones, keeping every unmentioned field.
 * @returns {{ fields: any[] } | { refusal: import('./dataTools').TableMerge }}
 */
function retainUnmentionedFields(oldFields, changes) {
    const byId = new Map(changes.map((field) => [field.id, field]));
    if (byId.size !== changes.length) return { refusal: { error: 'The same field was supplied more than once.' } };
    const fields = oldFields.map((field) => {
        const updated = byId.get(field.id);
        byId.delete(field.id);
        return updated ?? field;
    });
    fields.push(...byId.values());
    if (fields.length > DATA_LIMITS.MAX_FIELDS_PER_TABLE) {
        return { refusal: { error: `fields: max ${DATA_LIMITS.MAX_FIELDS_PER_TABLE} fields per table.` } };
    }
    if (new Set(fields.map((f) => f.key)).size !== fields.length) {
        return { refusal: { error: 'The merge would give two fields the same key. Pick a different key.' } };
    }
    return { fields };
}

/** Relation targets must resolve within the NEXT model (self-relations ok). */
function relationRefusal(model, tables, tableId, fields) {
    const knownIds = new Set(tables.map((t) => t.id));
    knownIds.add(tableId);
    const f = fields.find((x) => x.type === 'relation' && !knownIds.has(x.relation.table));
    if (!f) return null;
    return {
        error: `Field "${f.key}" points at unknown table ${JSON.stringify(f.relation.table)}.`,
        _fixHint: `${tableIdHint(model)} Create the parent table first (one app_upsert_table call per table), then reference its returned tbl_… id.`,
    };
}

/**
 * Declared indexes and derive rules onto the table: given replaces, null removes, absent keeps.
 * A reference that names no column is a mistyped key here, not a removed field: refused, where
 * a stored index that outlived its field is dropped with it.
 * @returns {import('./dataTools').TableMerge | null}
 */
function applyTableOptions(table, args, fields) {
    if (args.indexes === null) delete table.indexes;
    else if (args.indexes !== undefined) {
        const unknown = unknownIndexRefs(table, args.indexes);
        if (unknown.length) {
            return {
                error: `indexes names ${unknown.map((r) => JSON.stringify(r)).join(', ')}, which is no field of "${table.key}".`,
                _fixHint: `An index lists field keys of this table with a stored column: ${fields.map((f) => f.key).join(', ')} (or ${SYSTEM_COLUMNS.filter((c) => c !== 'id').join(', ')}). For one column, indexed:true on the field does the same.`,
            };
        }
        table.indexes = args.indexes;
    }
    if (args.derive === null) delete table.derive;
    else if (args.derive !== undefined) table.derive = args.derive;
    if (args.deriveDetails === null) delete table.deriveDetails;
    else if (args.deriveDetails !== undefined) table.deriveDetails = args.deriveDetails;
    return null;
}

/**
 * The table as stored: name, icon and access as given or kept; declared
 * indexes and derive rules (schema 3, the catalogue's tableOption.indexes
 * and tableOption.derive): given replaces, null removes, absent keeps.
 * @returns {{ table: any } | { refusal: import('./dataTools').TableMerge }}
 */
function assembleTable(existing, args, { tableId, key, fields }) {
    const table = {
        ...(existing || {}),
        id: tableId,
        key,
        name: (typeof args.name === 'string' && args.name) ? args.name : (existing ? existing.name : key),
        icon: args.icon !== undefined ? args.icon : (existing ? existing.icon : null),
        fields,
    };
    if (args.access !== undefined) {
        if (!args.access || typeof args.access !== 'object' || Array.isArray(args.access)) {
            return { refusal: { error: 'access must be an object { default, roles?, rowFilters? }.' } };
        }
        table.access = args.access;
    }
    const refusal = applyTableOptions(table, args, fields);
    if (refusal) return { refusal };
    return { table };
}

/** The model's tables with this one evolved or added; null when a create would pass the app's table limit. */
function nextTablesOf(tables, existing, table) {
    if (existing) return tables.map((t) => (t.id === table.id ? table : t));
    const nextTables = [...tables, table];
    return nextTables.length > DATA_LIMITS.MAX_TABLES_PER_APP ? null : nextTables;
}

/** Resolve the requested field edits and check the whole resulting list. */
function tableFieldsOf(model, args, existing, { tableId, rowCount, tables, hints }) {
    const given = rawFieldsOf(args, existing);
    if ('refusal' in given) return given;
    const oldFields = existing?.fields || [];
    const merged = mergeFields(model, given.rawFields, existing, { tableId, rowCount, oldFields, hints });
    if ('refusal' in merged) return merged;
    const combined = args.fieldsMode === 'merge' ? retainUnmentionedFields(oldFields, merged.fields) : merged;
    if ('refusal' in combined) return combined;
    const { fields } = combined;
    const relation = relationRefusal(model, tables, tableId, fields);
    if (relation) return { refusal: relation };
    for (const field of merged.fields) {
        if (oldFields.some((old) => old.id === field.id)) continue;
        const readTime = readTimeHint(field, fields);
        if (readTime) hints.push(readTime);
    }
    if (merged.derivedFieldKeys.length) hints.push(`field keys derived from names: ${merged.derivedFieldKeys.join(', ')}.`);
    return { fields, oldFields };
}

/**
 * PURE merge of one app_upsert_table call into a data model. Returns
 * { model, table, hints } or { error, _fixHint }. Never touches the input.
 * @returns {import('./dataTools').TableMerge}
 */
function mergeTableOp(model, args, rowCounts = {}) {
    if (args.fieldsMode !== undefined && !['merge', 'replace'].includes(args.fieldsMode)) {
        return { error: 'fieldsMode must be "merge" or "replace".' };
    }
    /** @type {string[]} */
    const hints = [];
    const tables = Array.isArray(model.tables) ? model.tables : [];
    const found = existingTableOf(model, args, tables);
    if ('refusal' in found) return found.refusal;
    const { existing } = found;
    const keyed = tableKeyOf(args, existing, tables, hints);
    if ('refusal' in keyed) return keyed.refusal;
    const tableId = existing ? existing.id : newTableId();
    const rowCount = Math.max(0, parseInt(rowCounts[tableId], 10) || 0);
    const resolved = tableFieldsOf(model, args, existing, { tableId, rowCount, tables, hints });
    if ('refusal' in resolved) return resolved.refusal;

    const { fields, oldFields } = resolved;
    const assembled = assembleTable(existing, args, { tableId, key: keyed.key, fields });
    if ('refusal' in assembled) return assembled.refusal;
    const { table } = assembled;
    hints.push(...[droppedFieldsHint(oldFields, fields), staleIndexHint(table, oldFields), deriveHint(args, rowCount)].filter((h) => h !== null));
    const nextTables = nextTablesOf(tables, existing, table);
    if (!nextTables) return { error: `The app already has ${DATA_LIMITS.MAX_TABLES_PER_APP} tables (the maximum).` };
    return { model: { ...model, tables: nextTables }, table, hints };
}

/**
 * Row filters are the only free-form expressions a data model carries: the AI write passes the
 * SAME save-time gate as the human PUT /:id/schema path. The warnings go with the result.
 * @returns {{ refusal?: Record<string, unknown>, warnings: string[] }}
 */
function rowFilterCheck(canonical, mergedTable) {
    const { validateRowFilter, rowFilterWarnings: warningsOf } = require('../rlsGateway');
    const canonTable = findModelTable(canonical, mergedTable.id) || mergedTable;
    const rowFilters = (canonTable.access && typeof canonTable.access.rowFilters === 'object') ? canonTable.access.rowFilters : null;
    /** @type {string[]} */
    const errorsOut = [];
    /** @type {string[]} */
    const warnings = [];
    for (const roleKey of Object.keys(rowFilters || {})) {
        const { ok, errors } = validateRowFilter(rowFilters[roleKey], canonTable);
        if (!ok) errorsOut.push(`role "${roleKey}": ${errors.join('; ')}`);
        for (const w of warningsOf(rowFilters[roleKey], canonTable)) warnings.push(`access.rowFilters role "${roleKey}": ${w}`);
    }
    if (!errorsOut.length) return { warnings };
    return { warnings, refusal: {
        error: `access.rowFilters on "${canonTable.key}" are not expressible as a row filter — fix every error below, then call the tool again.`,
        errors: errorsOut,
        _fixHint: 'A row filter compares record.<field> / viewer.<attr> / literals with == != < <= > >= combined by && || ! — no function calls, arithmetic or bracket access. viewer has id, role, email, orgId and the list groups; a list only stands in `record.<text field> in viewer.groups`. One string per role, or { read, update, delete } with a string each: an operation left out follows read, and `true` gives it every row.',
    } };
}

/** What a saved app_upsert_table returns: the table as stored, the migration and the hints. */
function upsertResult(draftWrap, persisted, { base, canonical, merged, warnings }) {
    const saved = findModelTable(draftWrap.dataModel, merged.table.id) || merged.table;
    const report = /** @type {{ report?: import('../../stores/studioAppData/migrationPreview.mts').MigrationReport | null }} */ (persisted).report || null;
    /** @type {Record<string, unknown>} */
    const result = {
        tableId: saved.id,
        key: saved.key,
        fields: (saved.fields || []).map((f) => ({ fieldId: f.id, key: f.key, type: f.type })),
        modelVersion: draftWrap.dataModelVersion,
        // A store without a report (an older stub) gets the plan line as before.
        migration: report ? report.summary : summariseMigration(migrationPlan(base, canonical)),
        rowCount: (draftWrap.rowCounts && draftWrap.rowCounts[saved.id]) || 0,
        ...reportLists(report),
    };
    const hints = [...merged.hints, ...warnings];
    if (hints.length) result._hints = hints;
    return result;
}

async function applyUpsertTable(draftWrap, args) {
    const base = currentDataModel(draftWrap);
    const op = (model) => mergeTableOp(model, args, draftWrap.rowCounts || {});
    const merged = op(base);
    if (merged.error) return merged;

    const { model: canonical } = canonicalizeDataModel(merged.model);
    const check = validateDataModel(canonical);
    if (check.errors.length) {
        return {
            error: 'The resulting data model would be invalid — fix every error below, then call the tool again.',
            errors: check.errors,
            _fixHint: 'Table/field keys are lowercase snake_case; relations must point at existing tbl_… ids.',
        };
    }
    const rowFilterGate = rowFilterCheck(canonical, merged.table);
    if (rowFilterGate.refusal) return rowFilterGate.refusal;
    const onUnconvertible = args.onUnconvertible === 'clear' ? 'clear' : 'refuse';
    if (args.dryRun === true) return dryRunUpsert(draftWrap, canonical, merged, onUnconvertible);

    const persisted = await persistDataModel(draftWrap, canonical, {
        rebase: (serverModel) => {
            const re = op(serverModel);
            if (re.error) return re;
            return canonicalizeDataModel(re.model).model;
        },
        saveOpts: { convertTypes: true, onUnconvertible },
    });
    const failed = dataModelPersistError(persisted);
    if (failed) return failed;

    return upsertResult(draftWrap, persisted, { base, canonical, merged, warnings: rowFilterGate.warnings });
}

/**
 * The non-empty recomputed / converted / unsupported / indexed lists of a migration report.
 * A recomputed entry carries `storage` and, on an engine that works the column out on
 * every read, a `note` saying so; an indexed entry the rows its build reads.
 */
function reportLists(report) {
    const out = {};
    for (const k of ['recomputed', 'converted', 'unsupported', 'indexed']) {
        if (report && Array.isArray(report[k]) && report[k].length) out[k] = report[k];
    }
    return out;
}

/** app_upsert_table { dryRun:true }: what the save would do to the rows; nothing is written. */
async function dryRunUpsert(draftWrap, canonical, merged, onUnconvertible) {
    if (!draftWrap.appId) {
        return { dryRun: true, migration: 'no schema change (the app has no rows yet)', recomputed: [], converted: [], unsupported: [] };
    }
    const studioAppDataStore = require('../../stores/studioAppDataStore');
    const res = await studioAppDataStore.previewDataModelChange(draftWrap.appId, draftWrap.userId, canonical, { onUnconvertible });
    if (!res.ok) return dataModelPersistError({ invalid: true, errors: res.errors || [] });
    const r = res.report;
    /** @type {Record<string, unknown>} */
    const out = {
        dryRun: true, saved: false, tableId: merged.table.id, modelVersion: res.currentVersion,
        migration: r.summary, recomputed: r.recomputed, converted: r.converted, unsupported: r.unsupported,
        ...(Array.isArray(r.indexed) && r.indexed.length ? { indexed: r.indexed } : {}),
    };
    if (r.converted.some((c) => c.unconvertible)) {
        out._fixHint = 'Some values cannot convert: fix those rows first (app_update_records), or save with onUnconvertible:"clear" to empty them.';
    }
    if (merged.hints.length) out._hints = merged.hints;
    return out;
}

module.exports = { mergeTableOp, applyUpsertTable, findTableRefs, applyRemoveTable, applySetRoles };
