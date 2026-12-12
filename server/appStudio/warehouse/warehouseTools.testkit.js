'use strict';

/**
 * The warehouse's builder tools without a database: a draft with one raw table and its source,
 * and ToolDeps (toolDeps.mts) whose members record what they were asked.
 *
 *   const { draft, deps, calls } = toolWorld({ rows: [...] });
 *   const answer = await inspectSourceTool(draft, { sourceId: SOURCE_ID }, deps);
 */

const { canonicalizeDataModel } = require('../dataModel');

const OWNER = 'owner-wt';
const SOURCE_ID = 'conn_src001';
const RAW_ID = 'tbl_raw001';
/** The id of the owner's saved database connection in a tool world. */
const DB_CONNECTION = '11111111-2222-3333-4444-555555555555';

const MODEL = canonicalizeDataModel({
    modelVersion: 2,
    tables: [{
        id: RAW_ID, key: 'contacts_raw', name: 'Contacts (raw)', layer: 'raw', subjectFields: ['email'],
        fields: [
            { id: 'fld_extid1', key: 'ext_id', name: 'External id', type: 'text' },
            { id: 'fld_email1', key: 'email', name: 'E-mail', type: 'text' },
            { id: 'fld_amount', key: 'amount', name: 'Amount', type: 'number' },
            { id: 'fld_remark', key: 'remark', name: 'Remark', type: 'text' },
        ],
    }],
    connectors: [{ id: SOURCE_ID, name: 'Contacts', kind: 'rest', url: 'https://api.example.test/contacts', auth: { type: 'bearer', credentialProvider: 'example_crm' }, load: { target: RAW_ID, strategy: 'full', key: ['ext_id'] } }],
}).model;

/** Source row `n`: a key, an e-mail, an amount, and a remark that names a person. */
const sourceRow = (n) => ({ ext_id: `k${n}`, email: `p${n}@example.test`, amount: n, remark: `Spoke with Person Number${n}` });

/**
 * @param {{ rows?: object[], available?: boolean, connections?: Array<{ provider: string, status: string }>, model?: object, confirmed?: boolean }} [o]
 *   confirmed: false: the owner has not confirmed the source in the Sources tab yet
 */
function toolWorld(o = {}) {
    const calls = { persist: [], audit: [], cancel: [], runNow: [], reads: 0, scans: [], detect: [] };
    const draft = { appId: 'app_wt', userId: OWNER, orgId: null, dataModel: structuredClone(o.model ?? MODEL), dataModelVersion: 3, rowCounts: { [RAW_ID]: 12 } };
    const rows = o.rows ?? Array.from({ length: 30 }, (_, i) => sourceRow(i + 1));
    const deps = {
        availability: async () => (o.available === false ? { ok: false, code: 'warehouse_off', message: 'Loading data at scale is off (STUDIO_WH_ENABLED).' } : { ok: true }),
        connections: async () => o.connections ?? [{ provider: 'example_crm', status: 'active' }],
        databaseConnections: async () => o.databaseConnections ?? [{ id: DB_CONNECTION, engine: 'postgres' }],
        providerOf: (id) => (id === 'crm' ? 'example_crm' : null),
        hasFile: async (_app, id) => id === 'att_ok',
        reader: () => async () => { calls.reads += 1; return { rows, next: null }; },
        scan: async (text) => {
            calls.scans.push(text);
            const entities = [...text.matchAll(/Person Number\d+/g)].map((m) => ({ text: m[0], category: 'Person' }));
            return { entities };
        },
        persist: async (d, next, rebase) => { calls.persist.push({ next, rebase }); d.dataModel = next; return { ok: true, version: 4 }; },
        listRuns: async () => [{ jobId: 'j1', kind: 'load', sourceId: SOURCE_ID, tableId: RAW_ID, status: 'done', rowsIn: 30, inserted: 30, updated: 0, deleted: 0, rejected: 0 }],
        cancelQueued: async (appId, sourceId) => { calls.cancel.push([appId, sourceId]); return 1; },
        runNow: async (app, sourceId) => { calls.runNow.push(sourceId); return { jobId: 'j2', existing: false }; },
        tableJobs: async () => ({ jobs: [], behind: [] }),
        confirmedOwner: async () => (o.confirmed === false ? null : OWNER),
        payload: {
            shieldCategories: async () => [],
            detect: async (text) => { calls.detect.push(text); return { entities: [] }; },
            optedIn: async () => new Set(),
        },
        audit: async (...a) => { calls.audit.push(a); },
    };
    return { draft, deps, calls, rows };
}

/**
 * ToolDeps.persist on a pgliteModelGuard kit (testUtils/pgliteModelGuard.js): the real save on
 * PGlite with its options, a refusal worded as persistDataModel words it, the report on success.
 */
function pglitePersist(kit, appId, ownerId) {
    return async (draft, next, _rebase, saveOpts) => {
        try {
            const out = await kit.save(appId, ownerId, next, { ...saveOpts, expectedVersion: draft.dataModelVersion });
            return out.ok ? { ok: true, version: out.version, report: out.report ?? null } : { error: 'Could not save the data model.' };
        } catch (e) {
            return { error: `Could not save the data model: ${e.message}` };
        }
    };
}

/**
 * The source's Settings form (wizard.mts wizardSettings) on a pgliteModelGuard kit: a tool world
 * that saves for real, the saved model as the kit holds it, and the deps wizardSettings takes.
 *
 *   const { world, saved, wizardDeps } = settingsWorld(kit, app.id, OWNER);
 */
function settingsWorld(kit, appId, ownerId) {
    const world = toolWorld();
    world.deps.persist = pglitePersist(kit, appId, ownerId);
    const saved = async () => {
        const { rows } = await kit.query('SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1', [appId]);
        return { model: rows[0].model, version: rows[0].model_version };
    };
    const wizardDeps = { tools: world.deps, getSaved: saved, aiValues: { optedInIds: async () => new Set(), setOptIn: async () => {} }, live: async () => ({ published: false, model: null }) };
    return { world, saved, wizardDeps };
}

module.exports = { toolWorld, pglitePersist, settingsWorld, sourceRow, MODEL, OWNER, SOURCE_ID, RAW_ID, DB_CONNECTION };
