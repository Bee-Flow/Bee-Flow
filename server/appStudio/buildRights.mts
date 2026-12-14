/**
 * What an app builder may do, next to the owner of the app: the ONE decision table. Every route
 * of an app answers a builder from here: the build gates (routes/studioApps/access.js
 * requireManageApps, gateOwnedApp, gateBuildableApp and gateBuilder, which every `/:id` route of
 * the Studio router carries: routes/studioApps/buildRights.test.js walks the router), the data
 * routes (routes/studio/appDataContext.js) and the run of the app in the preview
 * (routes/studioAppRunGate.js). The editor hides or marks the owner's parts from the same table
 * (GET /:id and GET /:id/draft answer `rights`).
 *
 *   read, owner and builder    the app, its draft, the data model, the rows in the designer, the
 *                              tests, the code files, the check before publication, the AI
 *                              capabilities
 *   preview, owner and builder running the draft in the editor's preview: actions, background runs,
 *                              the AI chat, documents, attachments and the app's images. A builder
 *                              runs it as a person of the app (`app_use`): their own app role and the
 *                              app's row rules decide what they read and write there, never the owner's
 *   write, owner and builder   screens and actions, data model objects, tests and their test data;
 *                              running the tests (they run in the app's test copy, where nothing acts
 *                              as the owner: appStudio/goLive/twin.mts). What only the owner
 *                              may change on a screen, an action or an object waits for the owner
 *                              (./ownerOnlyChanges.mts). The AI builder too: a builder's turn runs
 *                              the tools a builder may use and saves part by part as that builder,
 *                              so what it changes waits for the owner like the builder's own
 *                              (./builderTools/builderTurnRights.mts).
 *   owner only                 publishing, the app roles and the role mapping, the builders, code
 *                              files and builds, sources and connections, the check's policy and its
 *                              full run, the
 *                              triggers, the app's settings, the versions and putting one back, the
 *                              run log, deciding a change that waits, public pages, managing data in
 *                              bulk and exporting it, deleting
 *
 * Rows: the designer reads every row as the owner does (`rows`). Writing a row is not building the
 * app: a builder writes rows only as a person of the app (`app_use`), by its row rules, so a builder
 * without an app role deletes nothing, published app or not.
 *
 * A right a builder does not hold answers `owner_only` (403) with a sentence the editor shows in
 * the person's language; a person who is neither owner nor builder gets the 404 of an unknown app.
 *
 * The routes of the table are named as their router declares them (`METHOD /path`, as
 * `req.route.path` reads), whichever router of /api/studio-apps holds them. A route that is not in
 * ROUTE_RIGHTS is the owner's. Pure.
 */

export type BuildRole = 'owner' | 'builder';
export type Who = 'builder' | 'owner';

/** Every right, and who holds it: `builder` = the owner and the builders, `owner` = the owner only. */
export const BUILD_RIGHTS = Object.freeze({
    // read
    app: 'builder',
    draft: 'builder',
    data_model: 'builder',
    rows: 'builder',
    preview: 'builder',
    app_use: 'builder',
    tests: 'builder',
    code: 'builder',
    golive: 'builder',
    ai_capabilities: 'builder',
    // write, within the rules of what waits for the owner
    screens: 'builder',
    data_model_objects: 'builder',
    tests_write: 'builder',
    // the tests run in the app's test copy as nobody of the owner (appStudio/goLive/twin.mts); on a
    // server without one the runner itself refuses anyone but the owner (appTests/runTests.mts)
    tests_run: 'builder',
    // the AI builder, within the same rules (./builderTools/builderTurnRights.mts)
    ai_builder: 'builder',
    // a builder stops building the app (removing another builder is the owner's: the handler checks)
    leave: 'builder',
    // the owner's
    publish: 'owner',
    roles: 'owner',
    builders: 'owner',
    code_write: 'owner',
    sources: 'owner',
    policy: 'owner',
    triggers: 'owner',
    settings: 'owner',
    versions: 'owner',
    restore: 'owner',
    run_log: 'owner',
    decide_changes: 'owner',
    public_pages: 'owner',
    data_manage: 'owner',
    delete: 'owner',
} satisfies Record<string, Who>);

export type BuildRight = keyof typeof BUILD_RIGHTS;

/** The routes a builder may use, by the right they need. Any other route of an app is the owner's. */
export const ROUTE_RIGHTS: Readonly<Record<string, BuildRight>> = Object.freeze({
    'GET /:id': 'app',
    'GET /:id/ref': 'app',
    'GET /:id/runtime': 'preview',
    'GET /:id/draft': 'draft',
    'PUT /:id/draft': 'screens',
    'GET /:id/draft/step-diff': 'draft',
    'GET /:id/pending-changes': 'draft',
    'GET /:id/builders': 'app',
    'DELETE /:id/builders/:userId': 'leave',
    'GET /:id/data-model/parts': 'data_model',
    'PUT /:id/data-model/parts': 'data_model_objects',
    'GET /:id/data-model/versions': 'data_model',
    'GET /:id/data-model/versions/:version': 'data_model',
    'GET /:id/schema': 'data_model',
    'GET /:id/data/field-changes': 'data_model',
    'GET /:id/data/restore-points': 'data_model',
    'GET /:id/members': 'data_model',
    'GET /:id/data/tables': 'rows',
    'GET /:id/data/tables/:tableId/records': 'rows',
    'GET /:id/data/tables/:tableId/records/:recordId': 'rows',
    'POST /:id/data/query': 'rows',
    'POST /:id/data/batch': 'rows',
    'GET /:id/datasets': 'rows',
    'POST /:id/data/tables/:tableId/records': 'app_use',
    'PATCH /:id/data/tables/:tableId/records/:recordId': 'app_use',
    'DELETE /:id/data/tables/:tableId/records/:recordId': 'app_use',
    'POST /:id/actions/:actionId/step': 'preview',
    'POST /:id/actions/:actionId/step/stream': 'preview',
    'POST /:id/actions/:actionId/run': 'preview',
    'POST /:id/actions/:actionId/runs/end': 'preview',
    'GET /:id/actions/runs/:runId': 'preview',
    'POST /:id/actions/:actionId/background': 'preview',
    'GET /:id/actions/jobs': 'preview',
    'GET /:id/actions/jobs/:jobId': 'preview',
    'POST /:id/actions/jobs/:jobId/cancel': 'preview',
    'POST /:id/actions/jobs/:jobId/resume': 'preview',
    'POST /:id/ai/chat': 'preview',
    'GET /:id/documents': 'preview',
    'POST /:id/documents/compare': 'preview',
    'GET /:id/documents/:docId': 'preview',
    'GET /:id/documents/:docId/versions': 'preview',
    'GET /:id/assets': 'preview',
    'GET /:id/assets/:assetId': 'preview',
    'POST /:id/data/attachments': 'app_use',
    'GET /:id/data/attachments/:fileId': 'app_use',
    'GET /:id/data/attachments/:fileId/preview': 'app_use',
    'GET /:id/tests': 'tests',
    'GET /:id/tests/:testId': 'tests',
    'POST /:id/tests': 'tests_write',
    'PUT /:id/tests/:testId': 'tests_write',
    'POST /:id/tests/:testId/confirm': 'tests_write',
    'DELETE /:id/tests/:testId': 'tests_write',
    'POST /:id/tests/run': 'tests_run',
    'GET /:id/tests/data': 'tests',
    'PUT /:id/tests/data': 'tests_write',
    'POST /:id/tests/data/propose': 'tests_write',
    'GET /:id/code': 'code',
    'GET /:id/code/file': 'code',
    'POST /:id/code/check-model': 'code',
    'GET /:id/golive': 'golive',
    'GET /:id/ai-capabilities': 'ai_capabilities',
});

/** Whether a person with this role on the app holds the right. */
export function holds(role: BuildRole | null | undefined, right: BuildRight): boolean {
    if (role === 'owner') return true;
    return role === 'builder' && BUILD_RIGHTS[right] === 'builder';
}

/** The right a route needs from a builder, or null when the route is the owner's. */
export function rightOfRoute(method: string, path: string | null | undefined): BuildRight | null {
    if (!path) return null;
    return ROUTE_RIGHTS[`${method.toUpperCase()} ${path}`] ?? null;
}

/** Whether a builder may use this route (the owner may use every route of the app). */
export function builderMayUse(method: string, path: string | null | undefined): boolean {
    const right = rightOfRoute(method, path);
    return right !== null && BUILD_RIGHTS[right] === 'builder';
}

/** Every right with whether this role holds it: what the editor hides or marks. */
export function rightsOf(role: BuildRole): Record<BuildRight, boolean> {
    const out = {} as Record<BuildRight, boolean>;
    for (const right of Object.keys(BUILD_RIGHTS) as BuildRight[]) out[right] = holds(role, right);
    return out;
}

/** The refusal of an owner's part to a builder: a code, and a sentence by key for the editor. */
export const OWNER_ONLY = Object.freeze({
    code: 'owner_only',
    message: 'Only the owner of this app can do that.',
    msg: { key: 'studio_builders.owner_only' },
});
