// @typecheck strict
/**
 * Tenant-isolation fixtures: an App Studio app, one kind per
 * router that takes its id. What a fixture is and how the matrix drives
 * it is in testUtils/tenantFixtures.js, which puts these in its list.
 */

'use strict';

const { oneFile } = require('./helpers');

/** @type {import('../tenantFixtures').TenantFixture[]} */
const FIXTURES = [
    {
        // The data/schema/members routes of an App Studio app (routes/studioAppData.js). An app of
        // org B is unpublished, so a member of org A cannot even see it: 404 on every route.
        kind: 'studioApp',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioAppData'),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `App ${index}` });
            return app.id;
        },
        routes: [
            // PUT schema and POST members validate their body before the gate, so an empty body is a 400.
            'GET /api/studio-apps/:id/schema', 'GET /api/studio-apps/:id/members',
            'DELETE /api/studio-apps/:id/members/:userId', 'POST /api/studio-apps/:id/data/empty',
            // The app's data API and datasets. A member of org A gets "App not found" on each; the owner gets past
            // the app gate (a 200, the 400 of an empty body, or "App has no data model").
            'GET /api/studio-apps/:id/data/export', 'POST /api/studio-apps/:id/data/query', 'GET /api/studio-apps/:id/data/tables',
            'POST /api/studio-apps/:id/data/analysis',
            'GET /api/studio-apps/:id/data/tables/:tableId/records', 'POST /api/studio-apps/:id/data/tables/:tableId/records',
            'DELETE /api/studio-apps/:id/data/tables/:tableId/records/:recordId',
            'GET /api/studio-apps/:id/data/tables/:tableId/records/:recordId',
            'PATCH /api/studio-apps/:id/data/tables/:tableId/records/:recordId', 'GET /api/studio-apps/:id/datasets',
            'POST /api/studio-apps/:id/datasets', 'DELETE /api/studio-apps/:id/datasets/:datasetId',
            'PUT /api/studio-apps/:id/datasets/:datasetId',
            // The restore points of the data model (routes/studio/appDataRestore.mts).
            'GET /api/studio-apps/:id/data/restore-points', 'POST /api/studio-apps/:id/data/tables/:tableId/removed-fields/:fieldId/restore',
            'POST /api/studio-apps/:id/data/tables/:tableId/restore', 'POST /api/studio-apps/:id/data/tables/:tableId/removed/erase',
            // The change route of a field (routes/studio/appDataFieldChange.mts).
            'POST /api/studio-apps/:id/data/tables/:tableId/fields/:fieldId/change/preview',
            'POST /api/studio-apps/:id/data/tables/:tableId/fields/:fieldId/change', 'GET /api/studio-apps/:id/data/field-changes',
            'POST /api/studio-apps/:id/data/field-changes/:changeId/switch', 'POST /api/studio-apps/:id/data/field-changes/:changeId/finish',
            'POST /api/studio-apps/:id/data/field-changes/:changeId/cancel',
        ],
        bodies: {
            'POST /api/studio-apps/:id/data/analysis': { tableId: 'tasks', analysis: { kind: 'detect_anomalies', valueField: 'amount' } },
        },
    },
    {
        // The runtime routes of an App Studio app (routes/studioAppsRun.js): background jobs and
        // the automation bridge. The app of org B is unpublished: a member of org A gets the
        // app gate's 404 on every route before any body, job or action is looked at. /step is
        // not here: its body names a step index, which is validated before the gate.
        kind: 'studioAppRuntime',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioAppsRun'),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Runtime app ${index}` });
            return app.id;
        },
        routes: [
            'GET /api/studio-apps/:id/actions/jobs', 'GET /api/studio-apps/:id/actions/jobs/:jobId',
            'POST /api/studio-apps/:id/actions/jobs/:jobId/cancel', 'POST /api/studio-apps/:id/actions/jobs/:jobId/resume',
            'POST /api/studio-apps/:id/actions/:actionId/background', 'POST /api/studio-apps/:id/actions/:actionId/run',
            'GET /api/studio-apps/:id/actions/runs/:runId', 'POST /api/studio-apps/:id/actions/:actionId/runs/end',
        ],
    },
    {
        // The asset store (routes/studioAppAssets.mts) and the stored files (routes/studioAppFiles.js)
        // of an App Studio app, mounted together as in index.js. The app of org B is unpublished: a
        // member of org A gets 404 from the app gate on every route, the upload before its file is
        // read. The owner lists the (empty) asset store; the file routes answer the owner 404 for an
        // id that names no file, so they are not first. The two file POSTs read their body first.
        kind: 'studioAppFiles',
        mount: '/api/studio-apps',
        router: () => {
            const router = require('express').Router();
            router.use(require('../../routes/studioAppFiles'), require('../../routes/studioAppAssets.mts').studioAppAssetsRouter);
            return router;
        },
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Files app ${index}` });
            return app.id;
        },
        routes: [
            'GET /api/studio-apps/:id/assets', 'POST /api/studio-apps/:id/assets',
            'GET /api/studio-apps/:id/assets/:assetId', 'DELETE /api/studio-apps/:id/assets/:assetId',
            'GET /api/studio-apps/:id/data/attachments/:fileId', 'GET /api/studio-apps/:id/data/attachments/:fileId/preview',
            'DELETE /api/studio-apps/:id/data/attachments/:fileId',
        ],
    },
    {
        // The run log of an App Studio app (routes/studioApps/runLog.js): owner only, so a member
        // of org A gets 404 on the list and on a run, and the owner the list.
        kind: 'studioAppRunLog',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps/runLog'),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Run log app ${index}` });
            return app.id;
        },
        routes: ['GET /api/studio-apps/:id/runs', 'GET /api/studio-apps/:id/runs/:runId'],
    },
    {
        // The server triggers of an App Studio app (routes/studioApps/triggers.js): owner only, so
        // a member of org A gets 404 on the list and on the switch, and the owner the list.
        kind: 'studioAppTriggers',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps/triggers'),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Trigger app ${index}` });
            return app.id;
        },
        routes: [
            'GET /api/studio-apps/:id/triggers', 'PUT /api/studio-apps/:id/triggers/:triggerId',
            'GET /api/studio-apps/:id/triggers/:triggerId/webhook', 'POST /api/studio-apps/:id/triggers/:triggerId/webhook/secret',
            'POST /api/studio-apps/:id/triggers/:triggerId/webhook/rotate',
        ],
    },
    {
        // The code of an app (routes/studioApps/code.mts): the files and the build are the owner's,
        // an artifact the owner's or the published audience's. The app of org B is unpublished, so
        // a member of org A gets 404 on every route, and the owner the overview.
        kind: 'studioAppCode',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps/code.mts').codeRouter,
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Code app ${index}` });
            return app.id;
        },
        params: { digest: 'a'.repeat(64) },
        queries: {
            'GET /api/studio-apps/:id/code/file': 'path=components%2FProbe%2Findex.tsx',
            'PUT /api/studio-apps/:id/code/file': 'path=components%2FProbe%2Findex.tsx',
            'DELETE /api/studio-apps/:id/code/file': 'path=components%2FProbe%2Findex.tsx',
        },
        bodies: {
            'POST /api/studio-apps/:id/code/check-model': { model: { tables: [] } },
            'PUT /api/studio-apps/:id/code/file': { text: 'export {};\n', expectedVersion: 0 },
            'DELETE /api/studio-apps/:id/code/file': { expectedVersion: 1 },
            'POST /api/studio-apps/:id/code/build': {},
            'POST /api/studio-apps/:id/code/check-step': { code: 'function main() { return 1; }', language: 'ts' },
            'POST /api/studio-apps/:id/code/errors': { errors: [{ component: 'Probe', buildId: null, kind: 'render' }] },
        },
        routes: [
            'GET /api/studio-apps/:id/code', 'GET /api/studio-apps/:id/code/file', 'GET /api/studio-apps/:id/code/artifacts/:digest', 'POST /api/studio-apps/:id/code/check-model',
            'PUT /api/studio-apps/:id/code/file', 'DELETE /api/studio-apps/:id/code/file', 'POST /api/studio-apps/:id/code/build',
            'POST /api/studio-apps/:id/code/check-step', 'POST /api/studio-apps/:id/code/errors',
        ],
    },
    {
        // The code libraries of an organisation (routes/studioApps/orgLibraries.mts): the library of org B is
        // read from B's own organisation only, so a member of org A gets 404 on every route (or 403 where
        // the change needs the right to manage apps), and the owner reads it.
        kind: 'studioOrgLibrary',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps/orgLibraries.mts').makeLibrariesRouter(),
        create: async ({ orgId, userId, index }) => {
            const library = await require('../../stores/studioAppCode/index.mts').orgLibraryStore().create({ orgId, name: `matrix-${index}`, title: `Library ${index}`, userId });
            if (!library) throw new Error('the matrix library name is taken');
            return library.id;
        },
        params: { releaseHash: 'a'.repeat(64) },
        bodies: {
            'PUT /api/studio-apps/libraries/:libraryId': { files: [{ path: 'index.ts', text: 'export {};\n' }] },
            'POST /api/studio-apps/libraries/:libraryId/releases': {},
        },
        routes: [
            'GET /api/studio-apps/libraries/:libraryId', 'PUT /api/studio-apps/libraries/:libraryId', 'DELETE /api/studio-apps/libraries/:libraryId',
            'GET /api/studio-apps/libraries/:libraryId/releases', 'POST /api/studio-apps/libraries/:libraryId/releases',
            'GET /api/studio-apps/libraries/:libraryId/releases/:releaseHash',
        ],
    },
    {
        // What the AI of an app can reach (routes/studioApps/aiCapabilities.js): owner only, so a
        // member of org A gets 404, and the owner the capabilities.
        kind: 'studioAppAiCapabilities',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps/aiCapabilities'),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `AI app ${index}` });
            return app.id;
        },
        routes: ['GET /api/studio-apps/:id/ai-capabilities'],
    },
    {
        // The saved tests of an app (routes/studioApps/tests.mts): every route sits behind the
        // editor gate of the app, so a member of org A gets 404 on all of them.
        kind: 'studioAppTests',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps/tests.mts').makeTestsRouter(),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Tests app ${index}` });
            return app.id;
        },
        params: { testId: '00000000-0000-4000-8000-000000000001' },
        bodies: {
            'POST /api/studio-apps/:id/tests': { kind: 'action', target: { actionId: 'a1' }, name: 'probe', spec: { expect: [] } },
            'PUT /api/studio-apps/:id/tests/:testId': { spec: { expect: [] } },
            'POST /api/studio-apps/:id/tests/:testId/confirm': { intent: 'probe' },
            'POST /api/studio-apps/:id/tests/:testId/baseline/approve': { revision: 0 },
            'PUT /api/studio-apps/:id/tests/data': { personas: [{ key: 'probe' }] },
            'POST /api/studio-apps/:id/tests/data/propose': {},
        },
        routes: [
            'GET /api/studio-apps/:id/tests',
            'POST /api/studio-apps/:id/tests',
            'POST /api/studio-apps/:id/tests/run',
            'GET /api/studio-apps/:id/tests/:testId',
            'GET /api/studio-apps/:id/tests/:testId/runs',
            'PUT /api/studio-apps/:id/tests/:testId',
            'POST /api/studio-apps/:id/tests/:testId/confirm',
            'GET /api/studio-apps/:id/tests/:testId/baseline',
            'POST /api/studio-apps/:id/tests/:testId/baseline/approve',
            'DELETE /api/studio-apps/:id/tests/:testId/baseline/proposal',
            'DELETE /api/studio-apps/:id/tests/:testId',
            'GET /api/studio-apps/:id/tests/data',
            'PUT /api/studio-apps/:id/tests/data',
            'POST /api/studio-apps/:id/tests/data/propose',
        ],
    },
    {
        // The check before publication (routes/studioApps/goLive.mts): owner only, so a member of
        // org A gets the 404 of an unknown app on every route.
        kind: 'studioAppGoLive',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps/goLive.mts').makeGoLiveRouter(),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Check app ${index}` });
            return app.id;
        },
        bodies: {
            'PUT /api/studio-apps/:id/golive/policy': { policy: 'warn' },
            'POST /api/studio-apps/:id/golive/approval': { keys: ['probe'] },
        },
        routes: [
            'GET /api/studio-apps/:id/golive',
            'GET /api/studio-apps/:id/golive/waiting',
            'POST /api/studio-apps/:id/golive/run',
            'PUT /api/studio-apps/:id/golive/policy',
            'POST /api/studio-apps/:id/golive/approval',
        ],
    },
    {
        // The address of a webhook trigger (routes/studioAppWebhook.mts), served beside the owner's
        // trigger list so the kind has a route its owner reads. The address is not an organisation's
        // id: a session of org A (of anyone) is no credential there, and without a signature every
        // address answers the same 404. What the signature opens is driven by routes/studioAppWebhook.test.js.
        kind: 'studioAppWebhook',
        mount: '/api',
        router: () => {
            const router = require('express').Router();
            router.use('/studio-apps', require('../../routes/studioApps/triggers'));
            router.use('/app-hooks', require('../../routes/studioAppWebhook.mts').studioAppWebhookRouter);
            return router;
        },
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Webhook app ${index}` });
            return app.id;
        },
        routes: ['GET /api/studio-apps/:id/triggers', 'POST /api/app-hooks/:endpointId'],
    },
    {
        // The app itself and the rest of the routes under its id, served by the routers index.js mounts at
        // /api/studio-apps (crud, publish, versions, public pages, runtime, connectors, large datasets, the
        // browse step and the document viewer). The app of org B is unpublished: a member of org A gets the
        // app's 404 on every route, or the 403 of manage_apps on the authoring routes; the organisation admin
        // of A, who holds manage_apps in A, gets the app's 404. The owner reads the app. The bodies and query
        // strings are what each schema accepts, so the answer is the gate's and not the schema's 400.
        kind: 'studioAppCore',
        mount: '/api/studio-apps',
        router: () => require('express').Router()
            .use(require('../../routes/studioApps'))
            .use(require('../../routes/studioAppsRun'))
            .use(require('../../routes/studioAppData'))
            .use(require('../../routes/studioAppConnectors'), require('../../routes/studioAppMailImport.mts').studioAppMailImportRouter)
            .use(require('../../routes/studioAppDerive.mts').studioAppDeriveRouter)
            .use(require('../../routes/studioAppFiles'), require('../../routes/studioAppAssets.mts').studioAppAssetsRouter)
            .use(require('../../routes/studioAppDatasets'))
            .use(require('../../routes/studioAppBrowse'), require('../../routes/studioAppDocuments')),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Core app ${index}` });
            return app.id;
        },
        routes: [
            'GET /api/studio-apps/:id', 'GET /api/studio-apps/:id/export', 'GET /api/studio-apps/:id/data/connectors',
            'GET /api/studio-apps/:id/data/connectors/:connectorId/import-log',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/import-log/:entryId/import-again',
            'GET /api/studio-apps/:id/data/connectors/sync-status', 'GET /api/studio-apps/:id/documents',
            'GET /api/studio-apps/:id/documents/:docId', 'GET /api/studio-apps/:id/documents/:docId/versions',
            'GET /api/studio-apps/:id/large-datasets', 'GET /api/studio-apps/:id/large-datasets/:datasetId',
            'GET /api/studio-apps/:id/public-pages', 'GET /api/studio-apps/:id/runtime',
            'GET /api/studio-apps/:id/runtime/connectors/status', 'GET /api/studio-apps/:id/versions',
            'PATCH /api/studio-apps/:id/nextcloud-menu', 'PATCH /api/studio-apps/:id/publish',
            'POST /api/studio-apps/:id/actions/:actionId/step', 'POST /api/studio-apps/:id/actions/:actionId/step/stream',
            'POST /api/studio-apps/:id/ai/chat', 'POST /api/studio-apps/:id/check',
            'POST /api/studio-apps/:id/data/attachments', 'POST /api/studio-apps/:id/data/attachments/materialize',
            'POST /api/studio-apps/:id/data/batch', 'POST /api/studio-apps/:id/data/connectors/:connectorId/import-preview',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/import-now',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/file-sample',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/inspect',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/mail-sample',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/run',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/sync',
            'POST /api/studio-apps/:id/data/connectors/:connectorId/verify', 'POST /api/studio-apps/:id/documents/compare',
            'POST /api/studio-apps/:id/large-datasets', 'POST /api/studio-apps/:id/large-datasets/:datasetId/complete',
            'POST /api/studio-apps/:id/public-pages', 'POST /api/studio-apps/:id/runtime/connectors/:connectorId/refresh',
            'POST /api/studio-apps/:id/template-upgrade', 'POST /api/studio-apps/:id/versions/:versionId/restore',
            'POST /api/studio-apps/:id/versions/:versionId/republish',
            'PUT /api/studio-apps/:id','PUT /api/studio-apps/:id/definition',
            'PUT /api/studio-apps/:id/large-datasets/:datasetId/parts/:n',
            'DELETE /api/studio-apps/:id/large-datasets/:datasetId', 'DELETE /api/studio-apps/:id/public-pages/:token',
            'DELETE /api/studio-apps/:id',
            // The derive rules of a table (routes/studioAppDerive.mts): owner only, the app's 404 for anyone else.
            'GET /api/studio-apps/:id/data/tables/:tableId/derive/run', 'POST /api/studio-apps/:id/data/tables/:tableId/derive/run',
            'POST /api/studio-apps/:id/data/tables/:tableId/derive/try', 'POST /api/studio-apps/:id/data/tables/:tableId/derive/propose',
        ],
        params: { n: '0', entryId: '1' },
        queries: {
            'GET /api/studio-apps/:id/documents': 'node=n-matrix',
            'GET /api/studio-apps/:id/documents/:docId': 'node=n-matrix',
            'GET /api/studio-apps/:id/documents/:docId/versions': 'node=n-matrix',
        },
        bodies: {
            'PATCH /api/studio-apps/:id/nextcloud-menu': { enabled: true },
            'PATCH /api/studio-apps/:id/publish': { isPublished: true },
            'POST /api/studio-apps/:id/actions/:actionId/step': { stepIndex: 0 },
            'POST /api/studio-apps/:id/actions/:actionId/step/stream': { stepIndex: 0 },
            'POST /api/studio-apps/:id/ai/chat': { nodeId: 'n-matrix', messages: [] },
            'POST /api/studio-apps/:id/data/attachments': oneFile(),
            'POST /api/studio-apps/:id/data/attachments/materialize': { attachmentId: 'att-matrix' },
            'POST /api/studio-apps/:id/data/batch': { reads: [{ tableId: 't-matrix' }] },
            'POST /api/studio-apps/:id/data/tables/:tableId/derive/run': { dryRun: true },
            'POST /api/studio-apps/:id/data/tables/:tableId/derive/try': { rules: [{ id: 'dr_matrix01', kind: 'split', target: 'a', from: 'b', separator: ' ', position: 0 }] },
            'POST /api/studio-apps/:id/data/tables/:tableId/derive/propose': { from: 'matrix' },
            'POST /api/studio-apps/:id/documents/compare': { node: 'n-matrix', left: { documentId: 'd-matrix' }, right: { documentId: 'd-matrix' } },
            'POST /api/studio-apps/:id/large-datasets': { name: 'matrix.vcf', bytes: 10 },
            'PUT /api/studio-apps/:id': { name: 'A name that must not land here' },
            'PUT /api/studio-apps/:id/definition': { definition: require('../../appStudio/componentSpecs').emptyDefinition('Matrix'), baseVersion: 1 },
        },
        orgAdminCaller: true,
    },
    {
        // A captured template in org B's gallery (routes/studioApps/templates.js). A member of org A gets the
        // template's 404, or the 403 of manage_apps on export and delete. Not run as the admin of A who is a
        // plain group member of B: being in B, they see B's gallery, as every member of B does.
        kind: 'studioAppTemplate',
        mount: '/api/studio-apps',
        router: () => require('../../routes/studioApps'),
        create: async ({ orgId, userId, index }) => {
            const template = await require('../../stores/studioAppTemplateStore').saveTemplate({
                organizationId: orgId, createdBy: userId, title: `Template ${index}`,
                payload: { definition: { screens: [] } },
            });
            if (!template) throw new Error('saveTemplate answered nothing');
            return template.id;
        },
        routes: [
            'GET /api/studio-apps/templates/:templateId', 'GET /api/studio-apps/templates/:templateId/export',
            'DELETE /api/studio-apps/templates/:templateId',
        ],
    },
    {
        // The App Studio builder's saved session of an app of org B (routes/ai/appStudioBuilder): kept per
        // app and owner, so a member of org A gets the 404 of no session.
        kind: 'studioAppBuilderSession',
        mount: '/api/studio-apps/builder',
        router: () => require('../../routes/ai/appStudioBuilder'),
        create: async ({ orgId, userId, index }) => {
            const studioAppStore = require('../../stores/studioAppStore');
            const app = await studioAppStore.createStudioApp({ userId, organizationId: orgId, name: `Builder app ${index}` });
            await studioAppStore.setBuilderSession(app.id, userId, { sessionId: `s-matrix-${index}`, appId: app.id, messages: [] });
            return app.id;
        },
        routes: ['GET /api/studio-apps/builder/session/:appId'],
    },
];

module.exports = { FIXTURES };
