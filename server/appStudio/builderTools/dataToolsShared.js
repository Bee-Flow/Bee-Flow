// @typecheck
// The one place the data tools reach into the automation validator (pickClosestId): layering budget counts requires.
const { pickClosestId } = require('../../utils/closestId.mts');
const { emptyDataModel } = require('../dataModel');
const { persistDraft } = require('./persistence');
const { fallback } = require('../../utils/bestEffort');
const log = require('../../telemetry/log');
const { migrationFailureReason, FAILURE_REASONS } = require('../../stores/studioAppData/migrationPreview.mts');

/**
 * The refusal every data tool gives for a LINKED table (source: datatable).
 * Its rows live in a Studio table — a Nextcloud mirror an automation fills, an
 * org table — and are read live. Seeding it would write fictional rows into
 * the real table (readwrite) or fail per row (read); evolving its fields here
 * would drift the copy from the source; a saved dataset cannot read it yet.
 */
function linkedTableRefusal(table, what) {
    const name = table.name || table.key || table.id;
    const bind = `Bind components to ${table.id} with {kind:"records"|"record"|"aggregate", tableId:"${table.id}"} using its field keys (${(table.fields || []).map((f) => f.key).join(', ')}).`;
    switch (what) {
        case 'seed':
            return {
                error: `"${name}" is a LINKED table — its rows live in the Studio table (${table.source.datatableId}) and are read live, so there is nothing to seed here.`,
                _fixHint: `${bind} If the table really is empty, rows are added in Nextcloud or Studio > Datatables, not by this app.`,
            };
        case 'fields':
            return {
                error: `"${name}" is a LINKED table — its columns come from the Studio table and cannot be changed here.`,
                _fixHint: 'Call app_link_datatable again for this table to refresh its field copy; only name, icon and access can change through app_upsert_table.',
            };
        case 'dataset':
            return {
                error: `Saved datasets cannot read the LINKED table "${name}" yet.`,
                _fixHint: `Use an inline {kind:"aggregate", tableId:"${table.id}", aggregates:[…], groupBy?:[…], pick?:{…}} binding on the component instead.`,
            };
        default:
            return { error: `"${name}" is a LINKED table.`, _fixHint: bind };
    }
}

const DATA_CONFLICT_ERROR = 'The data model changed in another tab (version conflict) — the draft state now shows the latest tables; retry the operation against them.';

/** The draft's data model as a mutable copy (empty model when none yet). */
function currentDataModel(draftWrap) {
    return (draftWrap.dataModel && typeof draftWrap.dataModel === 'object')
        ? structuredClone(draftWrap.dataModel)
        : emptyDataModel();
}

/**
 * Normalize a row-counts map onto TABLE IDS (the draftWrap/rendering
 * convention). The store keys row_counts by table KEY; tolerate either.
 */
function rowCountsById(model, counts) {
    const out = {};
    const c = (counts && typeof counts === 'object') ? counts : {};
    const tables = (model && Array.isArray(model.tables)) ? model.tables : [];
    for (const t of tables) {
        if (!t || typeof t.id !== 'string') continue;
        const n = c[t.id] !== undefined ? c[t.id] : c[t.key];
        if (n !== undefined) out[t.id] = Math.max(0, parseInt(n, 10) || 0);
    }
    return out;
}

/** Find a model table by tbl_… id (preferred) or physical key. */
function findModelTable(model, ref) {
    const tables = (model && Array.isArray(model.tables)) ? model.tables : [];
    return tables.find((t) => t && (t.id === ref || t.key === ref)) || null;
}

function tableIdHint(model) {
    const tables = (model && Array.isArray(model.tables)) ? model.tables : [];
    return tables.length
        ? `Known tables: ${tables.map((t) => `${t.id} (${t.key})`).join(', ')}.`
        : 'The app has no data tables yet — create one with app_upsert_table first.';
}

/**
 * The draft takes the newer data model and version a save found, so the next call works on it.
 * @param {Record<string, any>} draftWrap
 * @param {{ model?: Record<string, unknown>, currentVersion?: number }} newer
 */
function adoptNewerModel(draftWrap, newer) {
    draftWrap.dataModel = newer.model || emptyDataModel();
    draftWrap.dataModelVersion = newer.currentVersion;
}

/**
 * Write `nextModel` through studioAppDataStore.saveDataModel (CAS). Mirrors
 * persistDraft: creates the studio_apps row first when the draft has no appId
 * yet; on a version conflict it REBASES: re-applies the caller's PURE op onto the
 * server's model (`rebase(serverModel)` → next model or { error }) and retries ONCE.
 * `rebase` is required: every data model write says how its change is applied again
 * on a newer model (a tool without one is refused here, and the tool registry refuses
 * a data tool that does not declare it: toolRegistry.mts REBASE_RULE). A rebase that
 * stops, or a retry that conflicts again, saves nothing and leaves the draft on the
 * newer model. On success adopts model/version/rowCounts onto the draftWrap. Returns:
 *   { ok:true, version, model, report, rebased? } — adopted (report: the migration report)
 *   { invalid:true, errors }      — validateDataModel rejected (self-repair)
 *   { conversionRefused:true, conversions } / { migrationFailed:true, failure }
 *                                 — the save's own refusals (dataModelPersistError words them)
 *   { error }                     — persistent conflict / not found / store failure
 * `saveOpts` go to saveDataModel as they are (convertTypes, onUnconvertible).
 * A save that also rewrote the definition answers `definitionVersion` (the store's
 * definition rewrite); the draft's next definition save then finds that newer version and
 * rebases onto it (persistence.js persistDraft).
 */
async function persistDataModel(draftWrap, nextModel, /** @type {{ rebase: (serverModel: Record<string, unknown>) => Record<string, unknown>, saveOpts?: Record<string, unknown> }} */ { rebase, saveOpts = {} }) {
    if (typeof rebase !== 'function') {
        return { error: 'Could not save the data model: this change says nothing about how to apply it again when the model changed meanwhile (a data model write passes a rebase).' };
    }
    if (!draftWrap.appId) {
        const created = await persistDraft(draftWrap);
        if (created.error) return created;
    }
    const studioAppDataStore = require('../../stores/studioAppDataStore');
    // A builder's turn saves object by object as that builder: what only the owner may change waits
    // for the owner, and the answer carries the model as it is stored (`storedModel`).
    /** @type {(m: Record<string, unknown>, opts: Record<string, any>) => Promise<Record<string, any>>} */
    // What happens to values a type change cannot convert goes with it: emptying them waits for the owner.
    const save = draftWrap.partSaves
        ? (m, opts) => draftWrap.partSaves.saveModel(draftWrap, m, opts.expectedVersion ?? null, { onUnconvertible: opts.onUnconvertible })
        : (m, opts) => studioAppDataStore.saveDataModel(draftWrap.appId, draftWrap.userId, m, opts);
    try {
        let model = nextModel;
        let res = await save(model, {
            ...saveOpts,
            expectedVersion: draftWrap.dataModelVersion ?? null,
        });
        const rebased = !!res.conflict;
        if (res.conflict) {
            const next = rebase(res.model || emptyDataModel());
            if (next && next.error) {
                adoptNewerModel(draftWrap, res);
                return next;
            }
            model = next;
            res = await save(model, {
                ...saveOpts,
                expectedVersion: res.currentVersion,
            });
        }
        if (res.invalid) return { invalid: true, errors: res.errors };
        if (res.conversionRefused) return { conversionRefused: true, conversions: res.conversions || [], ...(draftWrap.partSaves ? { forBuilder: true } : {}) };
        if (res.migrationFailed) return { migrationFailed: true, failure: res.failure };
        if (res.conflict) {
            adoptNewerModel(draftWrap, res);
            return { error: DATA_CONFLICT_ERROR };
        }
        if (res.notFound) return { error: 'This app no longer exists — it may have been deleted in another tab. Start a new app.' };
        if (!res.ok) return { error: 'Could not save the data model.' };
        if (res.storedModel) model = res.storedModel;
        draftWrap.dataModel = model;
        draftWrap.dataModelVersion = res.version;
        // saveDataModel recounted rows authoritatively — refresh, best-effort.
        // The recount is of the per-app database; a LINKED table's rows were
        // never in it, so its live count is laid back over the result (the
        // route described the linked tables at the start of the turn).
        try {
            const counts = await studioAppDataStore.getRowCounts(draftWrap.appId, draftWrap.userId);
            const { overlayLinkedRowCounts } = require('../linkedTables');
            draftWrap.rowCounts = overlayLinkedRowCounts(rowCountsById(model, counts), draftWrap.linkedTables);
        } catch (err) { fallback('appStudio/builderTools/dataToolsShared:persistDataModel', err); /* stale counts are advisory */ }
        return {
            ok: true, version: res.version, model, report: res.report || null,
            ...(rebased ? { rebased: true } : {}),
            ...(typeof res.definitionVersion === 'number' ? { definitionVersion: res.definitionVersion } : {}),
        };
    } catch (e) {
        // A refusal the store words for the caller (409 managed part, 422 …) is passed on.
        const status = /** @type {{ status?: unknown }} */ (e).status;
        if (typeof status === 'number' && status >= 400 && status < 500) {
            return { error: `Could not save the data model: ${/** @type {Error} */ (e).message}` };
        }
        // Never the database's own text: it can quote a row value. The fixed reason and the
        // database's error code say what kind of refusal it was.
        const refusal = databaseRefusal(e);
        log.warn(`[StudioBuilder] data model save failed for ${draftWrap.appId}: ${refusal.reason}, ${refusal.code || 'no code'}`);
        return {
            error: `Could not save the data model: the database refused the change (${refusal.reason}${refusal.code ? `, code ${refusal.code}` : ''}). ${FAILURE_REASONS[refusal.reason]} Nothing was saved.`,
            reason: refusal.reason,
            ...(refusal.code ? { code: refusal.code } : {}),
        };
    }
}

/**
 * What a database error may say to the caller: the fixed reason id
 * (migrationPreview.mts FAILURE_REASONS) and the error code when it has the
 * shape of one (an SQLSTATE such as 2BP01, a SQLite code such as SQLITE_ERROR).
 * @param {unknown} e
 * @returns {{ reason: string, code: string }}
 */
function databaseRefusal(e) {
    const err = /** @type {{ sqlState?: unknown, code?: unknown }} */ (e && typeof e === 'object' ? e : {});
    const raw = String(err.sqlState ?? err.code ?? '');
    return { reason: migrationFailureReason(e), code: /^[A-Za-z0-9_]{1,40}$/.test(raw) ? raw : '' };
}

/** What the builder can do about a failed migration statement, by reason; the rest follows the op's kind. */
const FAILURE_FIX_HINTS = Object.freeze({
    dependent_computed: 'Change or remove the stored computed fields that read this column in the same call (failure.dependents names the ones the data model knows), or keep the column. When none is named, a column outside the data model reads it.',
    generated_chain: 'Write the expression of the stored computed field it reads (failure.dependents) out inside this one, or make that field read-time.',
    not_deterministic: 'Use only functions that give the same answer for the same row every time (no random, no current date or time).',
    unknown_function: 'Use a function both database engines have (coalesce, nullif, lower, upper, trim, substr, replace, length, abs, round, CASE … END), then call again.',
    indexed_column: 'An index or trigger that is not part of the data model uses this column: keep the column, or ask the app\'s owner to remove that index first.',
    timeout: 'The table is large: make the change in smaller steps (one field per call), or try again when the app is not in use.',
});

/** @type {Readonly<Record<string, string>>} */
const FAILED_VERB = Object.freeze({ convert: 'converted', recompute: 'recomputed', drop: 'removed', index: 'indexed' });

/**
 * The sentence that names the fields the data model ties to a failure.
 * @param {{ reason?: string, dependents?: string[] }} f
 */
function dependentsSentence(f) {
    const keys = Array.isArray(f.dependents) ? f.dependents : [];
    if (!keys.length) return '';
    const list = keys.map((k) => `"${k}"`).join(', ');
    return f.reason === 'generated_chain' ? ` It reads the stored computed field(s) ${list}.` : ` The stored computed field(s) ${list} read it.`;
}

/** Map persistDataModel's non-ok results to a tool result (or null when ok). */
function dataModelPersistError(persisted) {
    if (persisted.error) return persisted;
    if (persisted.invalid) {
        return {
            error: 'The data model failed validation — fix every error below, then call the tool again.',
            errors: persisted.errors,
            _fixHint: 'Table/field keys are lowercase snake_case; select fields need options; relations must point at existing tbl_… ids.',
        };
    }
    if (persisted.conversionRefused) {
        const bad = (persisted.conversions || []).filter((c) => c.unconvertible);
        return {
            error: `Nothing was saved: ${bad.map((c) => `${c.unconvertible} value(s) in ${c.table}.${c.field} cannot convert from ${c.from} to ${c.to}`).join('; ') || 'some values cannot convert'}.`,
            conversions: persisted.conversions,
            // A builder writes no rows (app_update_records is the owner's): emptying them is the way, and it waits for the owner.
            _fixHint: persisted.forBuilder
                ? 'Call again with onUnconvertible:"clear" to empty them; that change waits for the owner of the app to confirm it. Or keep the field as it is and add a new field.'
                : 'Fix those rows first (app_update_records), or call again with onUnconvertible:"clear" to empty them. dryRun:true lists examples.',
        };
    }
    if (persisted.migrationFailed) {
        const f = persisted.failure || {};
        const byKind = f.kind === 'recompute'
            ? 'Change the computed expr so it holds for every row (guard divisions with NULLIF, name only existing columns), then call again.'
            : 'Fix the rows that hold the value, or add a new field instead of converting this one.';
        return {
            error: `Nothing was saved: ${f.table}.${f.field} could not be ${FAILED_VERB[f.kind] || 'changed'}. ${f.message || ''}${dependentsSentence(f)}`.trim(),
            failure: f,
            _fixHint: /** @type {Record<string, string>} */ (FAILURE_FIX_HINTS)[f.reason] || byKind,
        };
    }
    return null;
}

module.exports = { pickClosestId, linkedTableRefusal, currentDataModel, rowCountsById, findModelTable, tableIdHint, persistDataModel, dataModelPersistError };
