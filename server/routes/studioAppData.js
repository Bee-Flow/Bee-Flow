// @typecheck strict
/**
 * App Studio v2 — DATA API (record CRUD + aggregation query).
 *
 * This is the sole, unbypassable path that turns a client request into SQL
 * against a per-app SQLite database. It is session-authenticated (App Studio
 * runs inside the SPA — there is NO preview token here), rate-limited per
 * viewer, and RLS-scoped: every read/write is compiled by ../appStudio/
 * queryCompiler.js with an access filter from ../appStudio/rlsGateway.js. A
 * client never sends SQL.
 *
 * Mounted at /api/studio-apps ALONGSIDE studioApps.js + studioAppsRun.js behind
 * requireCapability('app_studio').
 *
 * Endpoints:
 *   GET    /:id/data/tables                           — tables the viewer may READ (fields only)
 *   GET    /:id/data/tables/:tableId/records          — list (filter/sort/keyset), access-filtered
 *   POST   /:id/data/tables/:tableId/records          — create (create-gated; created_by = session)
 *   GET    /:id/data/tables/:tableId/records/:recordId — read one (hidden → 404)
 *   PATCH  /:id/data/tables/:tableId/records/:recordId — update (0 rows = 404)
 *   DELETE /:id/data/tables/:tableId/records/:recordId — delete (0 rows = 404)
 *   POST   /:id/data/query                            — saved dataset OR inline aggregate descriptor
 *   POST   /:id/data/batch                            — many reads, one request (per-read statuses)
 *   GET/PUT /:id/schema                               — owner-only data model (with rowFilter validation;
 *                                                       PUT { dryRun } previews, safe type conversions run)
 *   POST   /:id/data/empty                            — owner-only: delete all rows, keep the tables
 *   GET/POST/DELETE /:id/members                      — owner-only role assignment
 *
 * ── SECURITY MODEL (mirrors studioAppsRun.js) ───────────────────────
 *   • App visibility: owner always; else is_published + canReadStudioApp.
 *     Every not-visible answer is a uniform 404 — existence never leaks.
 *   • The per-app SQLite DB is owned by the app OWNER; data access runs
 *     acts-as-owner for the DB HANDLE (studioAppDbStore is keyed by ownerId =
 *     app.userId) while the RLS access filter scopes ROWS to the VIEWER.
 *   • Schema + membership are owner-only (canWriteStudioApp); a readable
 *     non-owner gets 403, an invisible one 404.
 *   • Generic 500s only — err.message never leaves the process except for the
 *     safe validation messages carried by Compile/AccessError (status 422/403/400)
 *     and quota errors (status 409, { error, code:'quota_exceeded', limit, used }).
 *   • Record writes funnel through actionExecutor.writeRecord — the single
 *     choke point that asserts storage quotas (create: row + byte caps;
 *     update: byte cap only; deletes stay quota-free so a full app can shrink).
 */

const express = require('express');
const router = express.Router();
const { validate } = require('../core/http/validate');
const { z, worded, idList, bodyOf, queryOf, choice, flag, wholeNumber, typeError } = require('../core/http/schemaParts');
// The runtime's own request shapes, shared with the public app routes.
const R = require('./studio/appRuntimeSchemas');
// The acknowledgements of the check before publication, shaped as in the publish body.
const R_GOLIVE = require('./studioApps/schemas');

// ── What the data routes accept ──────────────────────────────────────
// Closed, except two bodies whose keys are the app's own: a record write
// (its keys are the table's columns; the insert/update compiler refuses a
// column the table does not have, by name) and POST /data/query (the body is
// a read descriptor, checked field by field by the query compiler). What is
// closed here: `?refresh=yes` served the cache; a misspelled batch key, a
// dataset with `cacheTtlSeconds: "60"` (kept the default), a member with a
// misspelled `role` (became `member`) — all answered 200.
const idText = (/** @type {string} */ name) => worded(`${name} is an id.`).max(200, `${name} is an id.`);
const RefreshQuery = queryOf({ refresh: choice(['0', '1', 'true', 'false'], 'refresh is 1 to bypass the cache.').optional() }, 'A data query');
const AnalysisBody = bodyOf({
    tableId: idText('tableId').min(1),
    analysis: require('../appStudio/analytics/options.mts').analysisSchema,
    where: z.strictObject({ field: idText('field').min(1), value: z.union([z.string().min(1).max(250), z.number(), z.boolean()]) }).optional(),
}, 'Preview a local analysis on a viewer-readable app table');
const BatchBody = bodyOf({
    // The handler answers a missing or non-list `reads` itself, with its cap.
    reads: z.unknown().optional(),
}, 'A batch of reads');
// An export of a visual (routes/studio/appDataExportView.mts): the read the visual makes, and the file it becomes.
const ExportViewBody = bodyOf({
    read: z.record(z.string(), z.unknown(), { error: typeError({ required: 'read is the read the visual makes.', invalid: 'read is the read the visual makes.' }) }),
    nodeId: idText('nodeId'),
    format: choice(['csv', 'xlsx'], 'format is csv or xlsx.').optional(),
    locale: worded('locale is a language tag such as nl-NL.').max(35, 'locale is a language tag such as nl-NL.').optional(),
    name: worded('name is text.').max(120, 'name is at most 120 characters.').optional(),
    labels: z.record(z.string(), z.unknown(), { error: typeError({ invalid: 'labels is an object of short words.' }) }).optional(),
}, 'An export of a visual');
// A person switches their own report deliveries off or on (appStudio/reports/deliveryPreference.mts).
const DeliveryPreferenceBody = bodyOf({ deliver: flag('deliver is true or false.') }, 'A report delivery preference');
const datasetShape = {
    name: worded('name is text.').max(200, 'name is at most 200 characters.').optional(),
    tableId: idText('tableId').nullish(),
    source: z.record(z.string(), z.unknown(), { error: typeError({ invalid: 'source is an object.' }) }).optional(),
    descriptor: z.record(z.string(), z.unknown(), { error: typeError({ invalid: 'descriptor is an object.' }) }).optional(),
    cacheTtlSeconds: wholeNumber('cacheTtlSeconds is a whole number of seconds.').optional(),
};
const DatasetBody = bodyOf(datasetShape, 'A dataset');
const SchemaBody = bodyOf({
    model: z.record(z.string(), z.unknown(), { error: typeError({ required: 'model (object) is required', invalid: 'model (object) is required' }) }),
    expectedVersion: wholeNumber('expectedVersion is the version you loaded.').nullish(),
    activateBusinessRules: flag('activateBusinessRules is true or false.').optional(),
    // true: save nothing, answer what the change would do to the rows.
    dryRun: flag('dryRun is true or false.').optional(),
    // A type conversion meets values that cannot convert: refuse (default) or clear them.
    onUnconvertible: choice(['refuse', 'clear'], 'onUnconvertible is "refuse" or "clear".').optional(),
    // The check before publication (appStudio/goLive/modelGate.mts): what the owner acknowledges.
    goLiveAcks: R_GOLIVE.goLiveAcks,
    removedNameReasons: R_GOLIVE.removedNameReasons,
}, 'A data model');
const EmptyBody = bodyOf({
    // Ids of model tables; omitted or empty means every table the app owns.
    tableIds: idList('tableIds is a list of table ids.').optional(),
}, 'Emptying the data');
const RestoreBody = bodyOf({
    expectedVersion: wholeNumber('expectedVersion is the version you loaded.').nullish(),
    // Which restore point puts a field back, when the table panel lists more than one for it.
    pointId: worded('pointId is the id of a restore point.').trim().min(1, 'pointId is the id of a restore point.').max(80, 'pointId is the id of a restore point.').optional(),
    // A restore of a live app is a data model save: the check before publication may ask the same
    // acknowledgements and reasons (appStudio/goLive/modelGate.mts), answered as with PUT /schema.
    goLiveAcks: R_GOLIVE.goLiveAcks,
    removedNameReasons: R_GOLIVE.removedNameReasons,
}, 'Restoring a removed field or table');
// Erasing a person from a removed table: a raw table by source keys or a subject; an app table by a
// subject and the fields that identify someone (appStudio/goLive/restoreErase.mts).
const FIELDS_TEXT = 'fields lists the keys of the fields that identify the person, at most 20.';
const RemovedEraseBody = bodyOf({
    keys: z.array(worded('keys lists source keys.').min(1).max(500), { error: 'keys lists source keys.' }).min(1).max(10_000).optional(),
    subject: worded('subject is the value that identifies the person, at most 500 characters.').trim().min(1).max(500).optional(),
    fields: z.array(worded(FIELDS_TEXT).min(1, FIELDS_TEXT).max(200, FIELDS_TEXT), { error: FIELDS_TEXT }).min(1, FIELDS_TEXT).max(20, FIELDS_TEXT).optional(),
}, 'Erasing a person from a removed table').refine((b) => (b.keys === undefined) !== (b.subject === undefined), { message: 'Send either keys or subject, not both.' });
const RestorePointsQuery = queryOf({ tableId: idText('tableId').optional() }, 'The restore points');
// The change route of a field (appDataFieldChange.mts). A missing change is refused by the route
// itself, after the app gate (422 change_empty).
/** The steps of a field change after its start take no body. */
const NoBody = bodyOf({});
// The finish of a field change: the code components and saved tests (`code:<name>`, `test:<id>`) the owner says they changed.
const FinishBody = bodyOf({ handled: idList('handled is a list of the places you changed, as code:<name> or test:<id>.', 100).optional() }, 'Finishing a field change');
const FieldChangeBody = bodyOf({
    change: z.object({
        type: worded('change.type is a field type.').max(40, 'change.type is a field type.').optional(),
        required: flag('change.required is true or false.').optional(),
        unique: flag('change.unique is true or false.').optional(),
        computed: z.object({ expr: worded('change.computed.expr is a formula.').max(2000, 'change.computed.expr is at most 2000 characters.'), stored: flag('change.computed.stored is true or false.').optional() }).optional(),
        key: worded('the new field key is a field key.').max(64, 'the new field key is a field key.').optional(),
        name: worded('change.name is text.').max(200, 'change.name is at most 200 characters.').optional(),
    }, { error: typeError({ invalid: 'change is an object: { type?, required?, unique?, computed?, key?, name? }.' }) }).optional(),
}, 'A field change');
const MemberBody = bodyOf({
    userId: worded('userId is required').max(200, 'userId is an id.'),
    roleKey: worded('roleKey is the key of a role.').max(100, 'roleKey is the key of a role.').optional(),
}, 'Adding a member');

// requireAuth is the canonical gate from auth/permissions (verifies the
// user still exists in the DB, cached 5s, and destroys deleted-user sessions).
const { requireManageApps } = require('./studioApps/access');
const { requireAuth } = require('../auth/permissions');
// What every handler shares (limits, budgets, gates, the data context), then
// the handler bodies. This file keeps the request schemas and the route table.
const {
    readLimiter, writeLimiter, readDescriptorLimiter, exportViewLimiter, jsonBody, requireJson, bodySizeGuard,
} = require('./studio/appDataContext');
const Records = require('./studio/appDataRecords');
const Query = require('./studio/appDataQuery');
const Admin = require('./studio/appDataAdmin');
const Empty = require('./studio/appDataEmpty');
const Restore = require('./studio/appDataRestore.mts');
const FieldChange = require('./studio/appDataFieldChange.mts');
const ExportView = require('./studio/appDataExportView.mts');
const Delivery = require('./studio/appReportDelivery.mts');

// ── Tables and records ──────────────────────────────────────────────

router.get('/:id/data/tables', requireAuth, readLimiter, Records.listTables);
router.get('/:id/data/tables/:tableId/records', requireAuth, readLimiter, validate({ query: R.RecordsQuery }), Records.listRecords);
router.post('/:id/data/tables/:tableId/records', requireAuth, writeLimiter, requireJson, jsonBody, bodySizeGuard, Records.createRecord);
router.get('/:id/data/tables/:tableId/records/:recordId', requireAuth, readLimiter, Records.getRecord);
router.patch('/:id/data/tables/:tableId/records/:recordId', requireAuth, writeLimiter, requireJson, jsonBody, bodySizeGuard, Records.updateRecord);
router.delete('/:id/data/tables/:tableId/records/:recordId', requireAuth, writeLimiter, Records.deleteRecord);

// ── Export, query and batch ─────────────────────────────────────────

router.get('/:id/data/export', requireAuth, readLimiter, Query.exportData);
router.post('/:id/data/query', requireAuth, readLimiter, requireJson, jsonBody, bodySizeGuard, validate({ query: RefreshQuery }), Query.queryData);
router.post('/:id/data/analysis', requireAuth, readLimiter, requireJson, jsonBody, bodySizeGuard, validate({ body: AnalysisBody }), Query.previewAnalysis);
router.post('/:id/data/batch', requireAuth, readLimiter, requireJson, jsonBody, bodySizeGuard, validate({ body: BatchBody }), readDescriptorLimiter, Query.batchRead);
// What one visual shows, as a file (CSV or a spreadsheet), and the recipient's own switch for reports mailed to them.
router.post('/:id/data/export-view', requireAuth, readLimiter, exportViewLimiter, requireJson, jsonBody, bodySizeGuard, validate({ body: ExportViewBody }), ExportView.exportView);
router.get('/:id/data/report-delivery/me', requireAuth, readLimiter, Delivery.getDeliveryPreference);
router.put('/:id/data/report-delivery/me', requireAuth, writeLimiter, requireJson, jsonBody, bodySizeGuard, validate({ body: DeliveryPreferenceBody }), Delivery.deliveryPreference);

// ── Datasets, schema and members ────────────────────────────────────

router.get('/:id/datasets', requireAuth, readLimiter, Admin.listDatasets);
router.post('/:id/datasets', requireAuth, requireManageApps, writeLimiter, requireJson, jsonBody, bodySizeGuard, validate({ body: DatasetBody }), Admin.createDataset);
router.put('/:id/datasets/:datasetId', requireAuth, requireManageApps, writeLimiter, requireJson, jsonBody, bodySizeGuard, validate({ body: DatasetBody }), Admin.updateDataset);
router.delete('/:id/datasets/:datasetId', requireAuth, requireManageApps, writeLimiter, Admin.deleteDataset);
router.get('/:id/schema', requireAuth, Admin.getSchema);
router.put('/:id/schema', requireAuth, requireManageApps, jsonBody, bodySizeGuard, validate({ body: SchemaBody }), Admin.putSchema);
router.post('/:id/data/empty', requireAuth, requireManageApps, writeLimiter, requireJson, jsonBody, bodySizeGuard, validate({ body: EmptyBody }), Empty.emptyData);
// Restore points of the data model: a removed field or table back with its values (appDataRestore.mts).
router.get('/:id/data/restore-points', requireAuth, readLimiter, validate({ query: RestorePointsQuery }), Restore.listRestorePoints);
router.post('/:id/data/tables/:tableId/removed-fields/:fieldId/restore', requireAuth, requireManageApps, writeLimiter, jsonBody, bodySizeGuard, validate({ body: RestoreBody }), Restore.restoreField);
router.post('/:id/data/tables/:tableId/restore', requireAuth, requireManageApps, writeLimiter, jsonBody, bodySizeGuard, validate({ body: RestoreBody }), Restore.restoreTable);
// The warehouse erase reaches the raw tables of the model; what a removed one left behind is erased here.
router.post('/:id/data/tables/:tableId/removed/erase', requireAuth, requireManageApps, writeLimiter, jsonBody, bodySizeGuard, validate({ body: RemovedEraseBody }), Restore.eraseFromRemoved);
// The change route of a field the live version reads (appDataFieldChange.mts).
router.post('/:id/data/tables/:tableId/fields/:fieldId/change/preview', requireAuth, requireManageApps, readLimiter, jsonBody, bodySizeGuard, validate({ body: FieldChangeBody }), FieldChange.previewChange);
router.post('/:id/data/tables/:tableId/fields/:fieldId/change', requireAuth, requireManageApps, writeLimiter, jsonBody, bodySizeGuard, validate({ body: FieldChangeBody }), FieldChange.startChange);
router.get('/:id/data/field-changes', requireAuth, readLimiter, FieldChange.listChanges);
router.post('/:id/data/field-changes/:changeId/switch', requireAuth, requireManageApps, writeLimiter, validate({ body: NoBody }), FieldChange.switchChange);
router.post('/:id/data/field-changes/:changeId/finish', requireAuth, requireManageApps, writeLimiter, jsonBody, bodySizeGuard, validate({ body: FinishBody }), FieldChange.finishChange);
router.post('/:id/data/field-changes/:changeId/cancel', requireAuth, requireManageApps, writeLimiter, validate({ body: NoBody }), FieldChange.cancelChange);
router.get('/:id/members', requireAuth, Admin.listMembers);
router.post('/:id/members', requireAuth, requireManageApps, jsonBody, bodySizeGuard, validate({ body: MemberBody }), Admin.addMember);
router.delete('/:id/members/:userId', requireAuth, requireManageApps, Admin.removeMember);

// Map body-parser failures to JSON (default handler answers HTML).
router.use((/** @type {Error & { type?: string, status?: number, statusCode?: number }} */ err, /** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => {
    if (err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413) {
        return res.status(413).json({ error: 'Request body too large (max 64KB)' });
    }
    if (err?.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Invalid JSON body' });
    }
    if (err?.type === 'charset.unsupported' || err?.type === 'encoding.unsupported') {
        return res.status(415).json({ error: 'Unsupported content encoding' });
    }
    next(err);
});

module.exports = router;
