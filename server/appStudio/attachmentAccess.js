// @typecheck
/**
 * App Studio — "may this viewer read this attachment?", in ONE place.
 *
 * This lived only in routes/studioAppFiles.js, guarding the download endpoint.
 * The AI path never called it: aiRuntime.loadAttachment checked owner-scope and
 * the malware-scan flag and nothing else, while `ai_extract.source` resolves
 * from CLIENT-supplied formValues / vars / item. Any signed-in viewer could
 * therefore POST a step with a forged descriptor naming any fileId in the app
 * and have its text read out by the model — and with `writeTo`, written into a
 * table they are allowed to read.
 *
 * That gap was survivable while the only way to get a file into an app was to
 * upload it to a form yourself. It is not survivable now that a mailbox fills a
 * file column with whatever customers attach, so both callers go through here.
 *
 * The check is deliberately record-shaped rather than attachment-shaped: an
 * attachment is readable exactly when a record it hangs off is readable under
 * the viewer's RLS role. Runtime uploads carry a null recordId (the file exists
 * before the record does), so the link is then only visible from the record
 * side — hence the `contains` probe over file columns.
 */

'use strict';

const rlsGateway = require('./rlsGateway');
const queryCompiler = require('./queryCompiler');
const studioAppDbStore = require('../stores/studioAppDbStore');
const log = require('../telemetry/log');
const { isMissingTable } = require('../utils/isMissingTable');
const { fileIds } = require('./fileValues.mts');
const { viewerAttributesOf } = require('./viewerAttributes.mts');

/**
 * The access-scoped probe(s) proving a record this attachment hangs off exists
 * and is visible.
 *
 * COLUMN RIGHTS. A file sits in a file field, and a role that may not read that
 * field may not read the file either, whatever it may read of the row. So the
 * probes only look in the file fields the role reads (`readable`), an
 * attachment whose own field is hidden gets no probe at all, and on a table
 * that hides a field from the role a row found by id counts only when one of
 * the readable file fields holds the attachment (`holds`).
 */
function attachmentProbes(table, attachment, accessFilter) {
    const hidden = accessFilter && accessFilter.columns ? accessFilter.columns.hidden : [];
    const readable = (Array.isArray(table.fields) ? table.fields : [])
        .filter((f) => f && f.type === 'file' && !hidden.includes(f.key) && (!attachment.fieldKey || f.key === attachment.fieldKey));
    if (attachment.recordId) {
        if (!hidden.length) return [queryCompiler.compileGetById(table, attachment.recordId, accessFilter)];
        if (!readable.length) return [];
        const holds = (row) => readable.some((f) => fileIds(row[f.key], true).includes(attachment.id));
        return [{ ...queryCompiler.compileGetById(table, attachment.recordId, accessFilter), holds }];
    }
    // Filtering narrows the rows. Only an exact file descriptor can grant
    // access, never a partial id, a filename or text elsewhere in the JSON.
    return readable.map((f) => ({
        ...queryCompiler.compileRecordList(
            table, { filters: [{ field: f.key, op: 'contains', value: attachment.id }], limit: 1 }, accessFilter,
        ),
        holds: (row) => fileIds(row[f.key], true).includes(attachment.id),
    }));
}

/**
 * @param {{ id: string, userId: string }} app - the studio app row (userId = owner)
 * @param {NonNullable<Awaited<ReturnType<typeof import('../stores/studioAppDataStore').getAttachment>>>} attachment - a ledger row
 * @param {{ id: string | null, role: string | null, model: import('./builderTools/dataTools').DataModel | null,
 *   organizationId?: string | null }} viewer
 * @returns {Promise<boolean>}
 */
async function viewerMayReadAttachment(app, attachment, { id: viewerId, role, model, organizationId = null, ...rest }) {
    if (!attachment) return false;
    // The owner's own storage envelope — nothing to scope against.
    if (app.userId === viewerId) return true;
    if (!attachment.recordId && (attachment.isOwnUpload || attachment.isVisitorUpload)
        && !await hasFileReference(app, attachment.id, model)) return true;
    if (!role || role === 'owner' || !model || !Array.isArray(model.tables)) return false;

    // email / groups / orgId ride along when the caller resolved them (viewerAttributes.mts);
    // without them a row rule that reads one matches no row.
    const viewer = { ...viewerAttributesOf(rest), id: viewerId, role, organizationId };

    // Candidate tables: those carrying the attachment's file field, or every
    // readable table when the field key is unknown (legacy rows).
    const candidates = model.tables.filter((t) => {
        if (!rlsGateway.canRead(t, role)) return false;
        if (!attachment.fieldKey) return true;
        return (Array.isArray(t.fields) ? t.fields : [])
            .some((f) => f && f.key === attachment.fieldKey && f.type === 'file');
    });

    return readableInTable(app, attachment, candidates, viewer);
}

async function readableInTable(app, attachment, candidates, viewer) {
    for (const table of candidates) {
        try {
            const accessFilter = rlsGateway.compileAccessFilter(table, viewer.role, viewer, 'read');
            for (const { sql, params, holds } of attachmentProbes(table, attachment, accessFilter)) {
                const { rows } = await studioAppDbStore.query(app.userId, app.id, sql, params);
                if (rows && rows.length && (!holds || holds(rows[0]))) return true;
            }
        } catch (err) { if (!isMissingTable(err)) throw err; log.debug('this table is not readable for the role — try the next', err); }
    }
    return false;
}

/**
 * "May this role WRITE somewhere in the app?" — the upload permission rule,
 * shared by the attachment uploader (routes/studioAppFiles.js) and the dataset
 * uploader (routes/studioAppDatasets.js) so the two can never drift: uploading
 * lands bytes in the OWNER's storage envelope, so a read-only audience must be
 * refused on BOTH paths for the same reason.
 */
function roleMayWriteSomewhere(model, role) {
    if (!model || !Array.isArray(model.tables)) return false;
    return model.tables.some((t) => rlsGateway.resolveScope(t, role, 'create') === true
        || rlsGateway.resolveScope(t, role, 'update') !== 'none');
}

/**
 * The upload can predate the record, so an empty record id alone proves
 * nothing. A discard must check all file fields, including hidden ones. This
 * conservative test only answers whether to KEEP a file. No row leaves here.
 * @param {{ id: string, userId: string }} app
 * @param {string} id
 * @param {unknown} model
 */
async function hasFileReference(app, id, model) {
    const { tables = [] } = /** @type {{ tables?: Array<Record<string, any>> }} */ (model || {});
    for (const table of tables) {
        const owner = { id: app.userId, role: 'owner' };
        const fileFields = (table.fields || []).filter(f => f.type === 'file');
        if (!fileFields.length) continue;
        const access = rlsGateway.compileAccessFilter(table, 'owner', owner, 'read');
        for (const field of fileFields) {
            const { sql, params } = queryCompiler.compileRecordList(table, {
                filters: [{ field: field.key, op: 'contains', value: id }], limit: 1,
            }, access);
            const { rows } = await studioAppDbStore.query(app.userId, app.id, sql, params);
            if (rows.length) return true;
        }
    }
    return false;
}

/**
 * @param {{ id: string, userId: string }} app
 * @param {{id: string, recordId?: string|null, uploadRevision?: number}} upload
 * @param {{userId?: string, visitorId?: string}} actor
 * @param {unknown} [model]
 */
async function discardUpload(app, upload, actor, model) {
    if (upload.recordId || upload.uploadRevision === undefined) return false;
    const store = require('../stores/studioAppDataStore');
    const current = model ?? (await store.getDataModel(app.id, app.userId))?.model;
    if (await hasFileReference(app, upload.id, current)) return false;
    return store.discardPendingUpload(upload.id, app.id, app.userId, upload.uploadRevision, actor);
}

module.exports = { viewerMayReadAttachment, attachmentProbes, roleMayWriteSomewhere, hasFileReference, discardUpload };
