'use strict';

/**
 * A raw table of people (the full name is personal), a model table made from it as it is, and the
 * warehouse app they live in (warehouseApp.testkit.js): what the recipe tests share.
 *
 *   const { PEOPLE, MODEL_TABLE, peopleApp } = require('./peopleModel.testkit');
 *   const wh = peopleApp(test);
 */

const { useWarehouseApp, SOURCE } = require('./warehouseApp.testkit');

const PEOPLE = {
    id: 'tbl_raw001', key: 'people_raw', name: 'People (raw)', layer: 'raw', subjectFields: ['full_name'],
    access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fld_extid1', key: 'ext_id', name: 'External id', type: 'text' },
        { id: 'fld_name01', key: 'full_name', name: 'Name', type: 'text' },
        { id: 'fld_city01', key: 'city', name: 'City', type: 'text' },
        { id: 'fld_amount', key: 'amount', name: 'Amount', type: 'number' },
    ],
};

const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'people', name: 'People', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: PEOPLE.id }], refresh: 'manual' },
    fields: PEOPLE.fields.map((f) => ({ ...f, id: `${f.id}m` })),
};

/** The warehouse app of the people (see warehouseApp.testkit.js useWarehouseApp). */
const peopleApp = (test) => useWarehouseApp(test, { model: { modelVersion: 2, tables: [PEOPLE], connectors: [SOURCE] } });

/**
 * What the recipe tools are tested with (recipeTools.mts): the warehouse's deps with a log of what they were asked,
 * a draft of the owner over `world.model`, and `call(tool, args, draft?, tools?)`.
 */
function recipeToolKit(wh, owner) {
    const log = { reads: 0, audits: [], queued: [], persisted: [] };
    const world = { ai: { ok: true }, model: null };
    const toolDeps = {
        availability: async () => ({ ok: true }),
        payload: { shieldCategories: async () => [], detect: async () => ({ entities: [] }), optedIn: async () => new Set() },
        persist: async (draft, next) => { log.persisted.push(next); draft.dataModel = next; return { ok: true, version: 9 }; },
        audit: async (event, target, user, details) => { log.audits.push({ event, target, user, details }); },
    };
    const recipeDeps = {
        queryAi: async () => world.ai,
        modelDeps: (draft, tools) => ({
            getModel: async () => draft.dataModel, saveModel: async () => ({ ok: true }),
            availability: async () => ({ ok: true, tier: 'managed', consent: null }), appEngine: async () => 'pg', serverEngine: () => 'pg',
            queue: { enqueue: async (j) => { log.queued.push(j); return { jobId: 'j9', existing: false }; }, listRuns: async () => [] },
            rowCounts: async () => ({}),
            read: (app, sql, params) => { log.reads += 1; return wh.transaction(app, (run) => run(sql, params).then((r) => r.rows)); },
            audit: tools.audit,
        }),
    };
    const draftOf = (over = {}) => ({ appId: wh.app.id, userId: owner, orgId: 'org-wh', dataModel: structuredClone(world.model), rowCounts: {}, ...over });
    const call = (tool, args, draft = draftOf(), tools = toolDeps) => tool(draft, args, tools, recipeDeps);
    return { log, world, toolDeps, recipeDeps, draftOf, call };
}

module.exports = { PEOPLE, MODEL_TABLE, peopleApp, recipeToolKit };
