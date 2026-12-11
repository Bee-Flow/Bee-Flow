// @typecheck strict
/**
 * Tenant-isolation fixtures: the parts of an App Studio app that have their own routers (the
 * warehouse, measures, building with several people). What a fixture is and how the matrix drives
 * it is in testUtils/tenantFixtures.js, which puts these in its list.
 */

'use strict';

/** @type {import('../tenantFixtures').TenantFixture[]} */
const FIXTURES = [
    {
        // The warehouse of an app of org B (routes/studioWarehouse.mts): owner only, the app's 404 for anyone
        // else (the admin of A holds manage_apps in A and gets the 404), the 403 of manage_apps for a member.
        // The bodies are what each schema accepts, so the answer is the gate's and not the schema's 400.
        kind: 'studioWarehouse',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehouse.mts').studioWarehouseRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Warehouse app ${index}` });
            return app.id;
        },
        routes: [
            'GET /api/studio-apps/:id/warehouse', 'GET /api/studio-apps/:id/warehouse/runs',
            'POST /api/studio-apps/:id/warehouse/sources/confirm', 'POST /api/studio-apps/:id/warehouse/sources/:sourceId/run',
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/pause', 'POST /api/studio-apps/:id/warehouse/tables/:tableId/erase',
            'GET /api/studio-apps/:id/warehouse/connections', 'POST /api/studio-apps/:id/warehouse/sources/:sourceId/inspect',
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/trial', 'GET /api/studio-apps/:id/warehouse/ai-values',
            'POST /api/studio-apps/:id/warehouse/ai-values', 'POST /api/studio-apps/:id/warehouse/sources/plan',
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/remove',
            'GET /api/studio-apps/:id/warehouse/integrations', 'POST /api/studio-apps/:id/warehouse/sources/:sourceId/settings',
        ],
        bodies: {
            'POST /api/studio-apps/:id/warehouse/sources/plan': { step: 'inspect', source: { kind: 'rest' } },
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/settings': { name: 'Matrix source' },
            'POST /api/studio-apps/:id/warehouse/ai-values': { objectId: 'tbl_matrix', enabled: true },
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/pause': { paused: true },
            'POST /api/studio-apps/:id/warehouse/tables/:tableId/erase': { keys: ['k-matrix'] },
        },
        orgAdminCaller: true,
    },
    {
        // Org B's warehouse declaration (routes/studioWarehouseOrg.mts): its organisation administrator's only.
        // The id is the org's; the owner is made B's administrator so the first route answers 200.
        kind: 'studioWarehouseDeclaration',
        mount: '/api/studio-warehouse',
        router: () => require('../../routes/studioWarehouseOrg.mts').studioWarehouseOrgRouter,
        create: async ({ orgId, userId }) => {
            await require('./organisation').makeOwnerOrgAdmin(userId);
            return orgId;
        },
        routes: ['GET /api/studio-warehouse/orgs/:orgId/declaration', 'POST /api/studio-warehouse/orgs/:orgId/declaration'],
        orgAdminCaller: true,
    },
    {
        // The measures of an App Studio app, read through the batch door (routes/studioAppData.js,
        // appStudio/measureRead.mts) and as a saved dataset. The app of org B is unpublished: a member
        // of org A gets the app gate's 404 before any measure is compiled; the owner's batch answers 200
        // (each read answers for itself inside it).
        kind: 'measure',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioAppData'),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Measures app ${index}` });
            const { measureModel } = require('../measureWorld.testkit');
            const store = require('../../stores/studioAppDataStore');
            const save = async (/** @type {Record<string, unknown>} */ model) => {
                const saved = await store.saveDataModel(app.id, userId, model, {});
                if (!saved.ok) throw new Error(`the measures fixture's data model was not saved: ${JSON.stringify(saved).slice(0, 300)}`);
            };
            // Measures need the app's data on Postgres. Under the SQLite engine the app keeps the tables
            // only: the gate in front of the batch door is what the matrix asks about, and the run of the
            // matrix with app data in a database of its own saves the measures for real.
            try {
                await save(measureModel());
            } catch (err) {
                if (err?.code !== 'engine_pg_required') throw err;
                const { measures: _measures, calendar: _calendar, ...tablesOnly } = measureModel();
                await save(tablesOnly);
            }
            return app.id;
        },
        routes: ['POST /api/studio-apps/:id/data/batch'],
        bodies: { 'POST /api/studio-apps/:id/data/batch': { reads: [{ id: 'r-matrix', kind: 'measures', measures: ['revenue'] }] } },
    },
    {
        // Building an app with several people (routes/studioApps/builders.mts and its siblings): the owner or a
        // builder of the app only, so a member of org A gets 404, or the 403 of manage_apps on the owner's routes.
        kind: 'studioAppBuilders',
        mount: '/api/studio-apps',
        router: () => require('express').Router()
            .use(require('../../routes/studioApps/builders.mts').makeBuildersRouter())
            .use(require('../../routes/studioApps/draftParts.mts').makeDraftRouter())
            .use(require('../../routes/studioApps/modelParts.mts').makeModelPartsRouter()),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Built app ${index}` });
            return app.id;
        },
        params: { userId: 'u-matrix-a', changeId: 'apc_matrix', version: '1' },
        queries: { 'GET /api/studio-apps/:id/draft/step-diff': 'versionId=v-matrix' },
        bodies: {
            'POST /api/studio-apps/:id/builders': { userId: 'u-matrix-a' },
            'PUT /api/studio-apps/:id/draft': { saves: [{ part: 'order', baseRevision: 1, content: [] }] },
            'PUT /api/studio-apps/:id/data-model/parts': { saves: [{ part: 'model:access', baseRevision: 1, content: {} }] },
        },
        routes: [
            'GET /api/studio-apps/:id/builders', 'POST /api/studio-apps/:id/builders', 'DELETE /api/studio-apps/:id/builders/:userId',
            'GET /api/studio-apps/:id/draft', 'PUT /api/studio-apps/:id/draft', 'GET /api/studio-apps/:id/draft/step-diff',
            'GET /api/studio-apps/:id/pending-changes',
            'POST /api/studio-apps/:id/pending-changes/:changeId/confirm', 'POST /api/studio-apps/:id/pending-changes/:changeId/reject',
            'GET /api/studio-apps/:id/data-model/parts', 'PUT /api/studio-apps/:id/data-model/parts',
            'GET /api/studio-apps/:id/data-model/versions', 'GET /api/studio-apps/:id/data-model/versions/:version',
            'POST /api/studio-apps/:id/data-model/versions/:version/restore',
        ],
    },
];

module.exports = { FIXTURES };
