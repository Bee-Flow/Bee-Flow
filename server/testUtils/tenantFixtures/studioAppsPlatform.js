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
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/file',
            'GET /api/studio-apps/:id/warehouse/integrations', 'POST /api/studio-apps/:id/warehouse/sources/:sourceId/settings',
            'GET /api/studio-apps/:id/warehouse/databases/connections', 'POST /api/studio-apps/:id/warehouse/databases/connections',
            'POST /api/studio-apps/:id/warehouse/databases/test',
            'POST /api/studio-apps/:id/warehouse/databases/browse', 'POST /api/studio-apps/:id/warehouse/sources/:sourceId/inbox',
            // Model tables (appStudio/warehouse/modelTables.mts, modelAccess.mts): the owner's too.
            'GET /api/studio-apps/:id/warehouse/models', 'POST /api/studio-apps/:id/warehouse/models',
            'POST /api/studio-apps/:id/warehouse/models/preview', 'POST /api/studio-apps/:id/warehouse/models/:tableId/recipe',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/checks',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/refresh', 'POST /api/studio-apps/:id/warehouse/models/:tableId/access',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/held', 'POST /api/studio-apps/:id/warehouse/models/impact',
            'GET /api/studio-apps/:id/warehouse/graph',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/link-check', 'POST /api/studio-apps/:id/warehouse/models/:tableId/link',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/compare',
        ],
        bodies: {
            'POST /api/studio-apps/:id/warehouse/sources/plan': { step: 'inspect', source: { kind: 'rest' } },
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/file': { action: 'review', attachmentId: 'att_matrix', fileName: 'matrix.csv', format: 'csv' },
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/settings': { name: 'Matrix source' },
            'POST /api/studio-apps/:id/warehouse/ai-values': { objectId: 'tbl_matrix', enabled: true },
            'POST /api/studio-apps/:id/warehouse/databases/test': { host: 'db.example.test', database: 'matrix', user: 'reader', password: require('node:crypto').randomUUID() },
            'POST /api/studio-apps/:id/warehouse/databases/connections': { host: 'db.example.test', database: 'matrix', user: 'reader', password: require('node:crypto').randomUUID() },
            'POST /api/studio-apps/:id/warehouse/databases/browse': { engine: 'postgres', connection: 'conn-matrix' },
            'POST /api/studio-apps/:id/warehouse/sources/:sourceId/pause': { paused: true },
            'POST /api/studio-apps/:id/warehouse/tables/:tableId/erase': { keys: ['k-matrix'] },
            'POST /api/studio-apps/:id/warehouse/models': { from: 'tbl_matrix' },
            'POST /api/studio-apps/:id/warehouse/models/preview': { steps: [{ from: 'tbl_matrix' }] },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/checks': { action: 'review', expectedVersion: 1, check: { kind: 'row_count', min: 1, severity: 'warn' } },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/recipe': { steps: [{ from: 'tbl_matrix' }] },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/access': { roles: [], confirmed: true },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/held': { decision: 'reject' },
            'POST /api/studio-apps/:id/warehouse/models/impact': { tableId: 'tbl_matrix' },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/link-check': { field: 'email', toTable: 'tbl_matrix', toField: 'email' },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/link': { field: 'email', remove: true },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/compare': { steps: [{ from: 'tbl_matrix' }] },
        },
        orgAdminCaller: true,
    },
    {
        // The Activity list of an app of org B (routes/studioWarehouseActivity.mts): the owner's alone, the app's 404
        // for anyone else. Without the warehouse the owner's own call is refused with its reason (409).
        kind: 'studioWarehouseActivity',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehouseActivity.mts').studioWarehouseActivityRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Activity app ${index}` });
            return app.id;
        },
        routes: ['GET /api/studio-apps/:id/warehouse/activity'],
        ownerStatus: 409,
        orgAdminCaller: true,
    },
    {
        // What one row of a model table of an app of org B is, a split into a table of its own, "Make this a
        // model" and one table of things from several sources (routes/studioWarehouseSplit.mts): the owner's alone, the app's 404 for anyone else. Without the warehouse
        // the owner's own call is refused with its reason (409) before the model is read.
        kind: 'studioWarehouseSplit',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehouseSplit.mts').studioWarehouseSplitRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Split app ${index}` });
            return app.id;
        },
        routes: [
            'POST /api/studio-apps/:id/warehouse/models/:tableId/grain', 'POST /api/studio-apps/:id/warehouse/models/:tableId/split/preview',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/split',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/shape', 'POST /api/studio-apps/:id/warehouse/models/:tableId/make-model',
            'POST /api/studio-apps/:id/warehouse/key-map/preview', 'POST /api/studio-apps/:id/warehouse/key-map',
        ],
        bodies: {
            'POST /api/studio-apps/:id/warehouse/models/:tableId/grain': { fields: ['matrix_key'] },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/split/preview': { key: ['matrix_key'], columns: [], rule: 'common' },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/split': { name: 'Matrix things', key: ['matrix_key'], columns: [], rule: 'common' },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/shape': {},
            'POST /api/studio-apps/:id/warehouse/models/:tableId/make-model': { things: [{ key: 'matrix_key', name: 'Matrix things', columns: ['matrix_name'], rule: 'common' }] },
            'POST /api/studio-apps/:id/warehouse/key-map/preview': { sources: [{ table: 'tbl_matrix', key: 'matrix_key', label: 'A' }, { table: 'tbl_matrix2', key: 'matrix_key', label: 'B' }], columns: [], match: 'same' },
            'POST /api/studio-apps/:id/warehouse/key-map': { name: 'Matrix things', sources: [{ table: 'tbl_matrix', key: 'matrix_key', label: 'A' }, { table: 'tbl_matrix2', key: 'matrix_key', label: 'B' }], columns: [], match: 'same' },
        },
        ownerStatus: 409,
        orgAdminCaller: true,
    },
    {
        // What the query editor reads of the raw data of an app of org B (routes/studioWarehouseQuery.mts): the
        // owner's alone, like the preview of the rows. Without the warehouse the owner's own call is refused
        // with its reason (409): the gate answers before any row is read, and a stranger still gets the 404.
        kind: 'studioWarehouseQuery',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehouseQuery.mts').studioWarehouseQueryRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Query editor app ${index}` });
            return app.id;
        },
        routes: [
            'POST /api/studio-apps/:id/warehouse/query/measure', 'POST /api/studio-apps/:id/warehouse/query/profile',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/quarantine',
            'POST /api/studio-apps/:id/warehouse/query/column-check', 'POST /api/studio-apps/:id/warehouse/query/column-suggest',
        ],
        bodies: {
            'POST /api/studio-apps/:id/warehouse/query/measure': { steps: [{ from: 'tbl_matrix' }] },
            'POST /api/studio-apps/:id/warehouse/query/profile': { steps: [{ from: 'tbl_matrix' }] },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/quarantine': {},
            'POST /api/studio-apps/:id/warehouse/query/column-check': { steps: [{ from: 'tbl_matrix' }], name: 'matrix_column', expr: '1' },
            'POST /api/studio-apps/:id/warehouse/query/column-suggest': { steps: [{ from: 'tbl_matrix' }], examples: [{ values: {}, output: 'x' }] },
        },
        ownerStatus: 409,
        orgAdminCaller: true,
    },
    {
        // The Speed panel of a model table of an app of org B (routes/studioWarehouseSpeed.mts): the owner's alone.
        // Without the warehouse the owner's own read is refused with its reason (409); a stranger gets the 404.
        kind: 'studioWarehouseSpeed',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehouseSpeed.mts').studioWarehouseSpeedRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Speed app ${index}` });
            return app.id;
        },
        routes: ['GET /api/studio-apps/:id/warehouse/models/:tableId/speed', 'POST /api/studio-apps/:id/warehouse/models/:tableId/speed'],
        bodies: { 'POST /api/studio-apps/:id/warehouse/models/:tableId/speed': { action: 'dismiss', shape: 'matrix-shape' } },
        ownerStatus: 409,
        orgAdminCaller: true,
    },
    {
        // "Rebuild from … to …" of a model table of an app of org B (routes/studioWarehouseRebuild.mts): the owner's alone.
        // Without the warehouse the owner's own call is refused with its reason (409); a stranger gets the 404.
        kind: 'studioWarehouseRebuild',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehouseRebuild.mts').studioWarehouseRebuildRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Rebuild app ${index}` });
            return app.id;
        },
        routes: ['POST /api/studio-apps/:id/warehouse/models/:tableId/rebuild-preview', 'POST /api/studio-apps/:id/warehouse/models/:tableId/rebuild'],
        bodies: {
            'POST /api/studio-apps/:id/warehouse/models/:tableId/rebuild-preview': { field: 'day', from: '2026-01-01', to: '2026-01-31' },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/rebuild': { field: 'day', from: '2026-01-01', to: '2026-01-31' },
        },
        ownerStatus: 409,
        orgAdminCaller: true,
    },
    {
        // Access and privacy of an app of org B (routes/studioWarehousePrivacy.mts): the owner's alone, with or
        // without the warehouse; a stranger gets the 404, a member of org A the 403 of manage_apps.
        kind: 'studioWarehousePrivacy',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehousePrivacy.mts').studioWarehousePrivacyRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Privacy app ${index}` });
            return app.id;
        },
        routes: [
            'GET /api/studio-apps/:id/warehouse/privacy', 'POST /api/studio-apps/:id/warehouse/privacy/view-as',
            'POST /api/studio-apps/:id/warehouse/privacy/scan', 'POST /api/studio-apps/:id/warehouse/privacy/marks',
            'POST /api/studio-apps/:id/warehouse/privacy/erasure/preview', 'POST /api/studio-apps/:id/warehouse/privacy/erasure',
        ],
        bodies: {
            'POST /api/studio-apps/:id/warehouse/privacy/view-as': { role: 'staff' },
            'POST /api/studio-apps/:id/warehouse/privacy/scan': { tableId: 'tbl_matrix' },
            'POST /api/studio-apps/:id/warehouse/privacy/marks': { tableId: 'tbl_matrix', column: 'email', decision: 'personal' },
            'POST /api/studio-apps/:id/warehouse/privacy/erasure/preview': { subject: 'matrix@example.test' },
            'POST /api/studio-apps/:id/warehouse/privacy/erasure': { subject: 'matrix@example.test', confirmed: true },
        },
        orgAdminCaller: true,
    },
    {
        // History, a picture in time and a table in between of a model table of an app of org B
        // (routes/studioWarehouseTime.mts): the owner's alone. Without the warehouse the owner's own call is
        // refused with its reason (409); a stranger gets the 404.
        kind: 'studioWarehouseTime',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioWarehouseTime.mts').studioWarehouseTimeRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Time app ${index}` });
            return app.id;
        },
        routes: [
            'POST /api/studio-apps/:id/warehouse/models/:tableId/history', 'POST /api/studio-apps/:id/warehouse/models/:tableId/picture',
            'POST /api/studio-apps/:id/warehouse/models/:tableId/bridge',
        ],
        bodies: {
            'POST /api/studio-apps/:id/warehouse/models/:tableId/history': { columns: ['region'] },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/picture': { every: 'month' },
            'POST /api/studio-apps/:id/warehouse/models/:tableId/bridge': { bridge: true },
        },
        ownerStatus: 409,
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
        // The address of a pushed source's inbox (routes/studioWarehouseInbox.mts): no session, the secret of the
        // address is the credential. A session of org A (of anyone) is no credential there, and without the secret
        // every address answers the same 404. What the secret opens is driven by appStudio/warehouse/inbox.test.js.
        kind: 'studioWarehouseInbox',
        mount: '/api/studio-warehouse',
        router: () => require('../../routes/studioWarehouseInbox.mts').studioWarehouseInboxRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Inbox app ${index}` });
            return app.id;
        },
        routes: ['POST /api/studio-warehouse/inbox/:inboxId'],
        bodies: { 'POST /api/studio-warehouse/inbox/:inboxId': [{ id: 'x' }] },
        // Not even the owner's session opens it: the answer of an address without its secret is the 404 for everyone.
        ownerStatus: 404,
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
        // The export of a visual and a person's own switch for mailed reports validate their body before the gate.
        routes: ['POST /api/studio-apps/:id/data/batch', 'POST /api/studio-apps/:id/data/export-view', 'GET /api/studio-apps/:id/data/report-delivery/me', 'PUT /api/studio-apps/:id/data/report-delivery/me'],
        bodies: {
            'POST /api/studio-apps/:id/data/batch': { reads: [{ id: 'r-matrix', kind: 'measures', measures: ['revenue'] }] },
            'POST /api/studio-apps/:id/data/export-view': { read: { kind: 'measures', measures: ['revenue'] }, nodeId: 'n-matrix', format: 'csv' },
            'PUT /api/studio-apps/:id/data/report-delivery/me': { deliver: false },
        },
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
