// @typecheck strict
/**
 * forms.js — automationStore aggregate for the `form` trigger.
 *
 * A form page's `id` IS its public URL token AND its only credential, exactly
 * like automation_webhooks.id: 192 bits of entropy, stored as-is, looked up by
 * exact match. That is a deliberate choice (agreed with the owner): the URL is
 * meant to be pasted into a website, an email or a QR code, so it has to be
 * reproducible for the author. Rotating = replace the row; the old link 404s
 * immediately.
 *
 * The upload ledger is quarantine-first (studioAppFiles pattern): a row exists
 * only after a clean scan, and an upload that never reaches a submission
 * expires.
 */

const crypto = require('crypto');
const { initDB, run, getOne, getAll, withTransaction } = require('./core');
const { reserveFormReceipt, releaseFormReceipt } = require('./formReceipts.mts');
const { questionHash, claimUploadIds, ensureUploadRoom } = require('./formUploadClaims.mts');
const sessions = require('./formSessions');
const { rowToAutomation } = require('./rowMappers');
const { PENDING_CHANGES_SQL } = require('./lifecycle');
const { draftRevision } = require('../../shared/automation/draftRevision');

// How long an uploaded file may sit unclaimed before it is reaped. Long enough
// to fill in the rest of a long form, short enough that abandoned bytes do not
// accumulate.
const UPLOAD_TTL_MS = 6 * 60 * 60 * 1000;

const { AUDIENCES } = require('../../auth/formAudience');
const { makeFormTestPageStore } = require('./formTestPageStore.mts');

/**
 * @typedef PageRow
 * @property {string} id
 * @property {string} automation_id
 * @property {string | null} [trigger_step_id]
 * @property {string | Date} created_at
 * @property {string | Date | null} [last_seen_at]
 * @property {number | string | null} [submissions]
 * @property {string} [audience]
 * @property {unknown} [shared_groups]
 * @property {unknown} [shared_user_ids]
 * @property {string | null} [title]
 * @property {string | null} [description]
 * @property {boolean} [is_active]
 * @property {boolean} [is_draft]
 * @property {string} [user_id]
 * @property {unknown} [definition_json]
 * @property {unknown} [live_definition_json]
 * @property {number | null} [live_version]
 * @property {boolean} [is_test]
 * @property {string | null} [issued_by_user_id]
 * @property {string | Date | null} [expires_at]
 */
/**
 * @typedef UploadRow
 * @property {string} id
 * @property {string} form_page_id
 * @property {string} storage_key
 * @property {string} filename
 * @property {string} mime_type
 * @property {number | string | null} [size_bytes]
 * @property {boolean | null} [scanned]
 * @property {string | Date} created_at
 * @property {string | Date | null} [expires_at]
 * @property {string | null} [question_hash]
 * @property {string | Date | null} [claimed_at]
 */
/** @param {unknown} value */
function idList(value) {
    let arr = value;
    if (typeof value === 'string') {
        try { arr = JSON.parse(value || '[]'); } catch (_) { arr = []; }
    }
    if (!Array.isArray(arr)) return [];
    return Array.from(new Set(arr.filter(v => typeof v === 'string' && v)));
}

/** @param {PageRow | null} r */
function rowToPage(r) {
    if (!r) return null;
    return {
        id: r.id,
        automationId: r.automation_id,
        triggerStepId: r.trigger_step_id ?? null,
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at ?? null,
        submissions: Number(r.submissions || 0),
        // Who may fill it in (automation-form-audience-2026-09). A row from
        // before the column reads as 'org' — the rule it was made under.
        audience: AUDIENCES.includes(/** @type {string} */ (r.audience)) ? r.audience : 'org',
        sharedGroups: idList(r.shared_groups),
        sharedUserIds: idList(r.shared_user_ids),
        // A test link (formTestPageStore.mts): its own audience, the working copy.
        isTest: r.is_test === true,
        issuedByUserId: r.is_test === true ? (r.issued_by_user_id ?? null) : null,
        expiresAt: r.is_test === true ? (r.expires_at ?? null) : null,
    };
}

/**
 * A NEW page is the owner's until they share it: 'restricted' with nobody
 * on it. The column's own default is 'org', for the rows that predate it.
 * @param {string} automationId
 * @param {string | null} [triggerStepId]
 * @param {{ audience?: string, sharedGroups?: string[], sharedUserIds?: string[] }} [opts]
 */
async function createFormPage(automationId, triggerStepId = null, { audience = 'restricted', sharedGroups = [], sharedUserIds = [] } = {}) {
    await initDB();
    const id = crypto.randomBytes(24).toString('hex');
    const mode = AUDIENCES.includes(audience) ? audience : 'restricted';
    await run(
        `INSERT INTO automation_form_pages (id, automation_id, trigger_step_id, audience, shared_groups, shared_user_ids)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
        [id, automationId, triggerStepId, mode, JSON.stringify(idList(sharedGroups)), JSON.stringify(idList(sharedUserIds))],
    );
    return { id, automationId, triggerStepId, submissions: 0, audience: mode, sharedGroups: idList(sharedGroups), sharedUserIds: idList(sharedUserIds) };
}

/**
 * Who may fill the form in. Owner-scoped by `automationId` like every other
 * write on a page row. Returns the updated page, or null when the row is
 * not this automation's.
 * @param {string} id
 * @param {string} automationId
 * @param {{ audience: string, sharedGroups: string[], sharedUserIds: string[] }} opts
 */
async function setFormPageAudience(id, automationId, { audience, sharedGroups, sharedUserIds }) {
    await initDB();
    const mode = AUDIENCES.includes(audience) ? audience : 'restricted';
    const row = await getOne(
        `UPDATE automation_form_pages
            SET audience = $3, shared_groups = $4::jsonb, shared_user_ids = $5::jsonb
          WHERE id = $1 AND automation_id = $2
      RETURNING *`,
        [id, automationId, mode, JSON.stringify(idList(sharedGroups)), JSON.stringify(idList(sharedUserIds))],
    );
    return rowToPage(row);
}

/** @param {string} id */
async function getFormPage(id) {
    await initDB();
    // Exact match on the PK: no LIKE, no prefix search, so a partial token is
    // never a partial match.
    return rowToPage(await getOne('SELECT * FROM automation_form_pages WHERE id = $1', [id]));
}

/** @param {string} automationId */
async function getFormPagesForAutomation(automationId) {
    await initDB();
    const rows = await getAll('SELECT * FROM automation_form_pages WHERE automation_id = $1 AND is_test = FALSE ORDER BY created_at', [automationId]);
    return rows.map(rowToPage);
}

/**
 * Bump the counters after an accepted submission (best-effort, never blocks).
 * @param {string} id
 */
async function touchFormPage(id) {
    await initDB();
    await run(`UPDATE automation_form_pages SET last_seen_at = NOW(), submissions = submissions + 1 WHERE id = $1 AND is_test = FALSE`, [id]);
}

/**
 * @param {string} id
 * @param {string} automationId
 */
async function deleteFormPage(id, automationId) {
    await initDB();
    const { rowCount } = await run(`DELETE FROM automation_form_pages WHERE id = $1 AND automation_id = $2`, [id, automationId]);
    return rowCount > 0;
}

// The directory and Studio counts only need the visitor-facing heading
// and collection flag. Never pull both graphs, questions or step settings
// into Node for every form. Keep the bound trigger as the single entry in
// the projection, including pages tied to a secondary trigger.
const DIRECTORY_TRIGGER = `served.def#>>'{trigger,id}' AS primary_step_id,
    jsonb_build_object('trigger', jsonb_build_object(
    'id', entry.t->>'id', 'kind', entry.t->>'kind',
    'form', jsonb_build_object(
        'title', entry.t#>>'{form,title}',
        'description', entry.t#>>'{form,description}',
        'collect', entry.t#>'{form,collect}'))) AS definition_json`;
const DIRECTORY_JOIN = `CROSS JOIN LATERAL (
        SELECT COALESCE(NULLIF(a.live_definition_json,'null'::jsonb), a.definition_json) AS def
    ) served
    CROSS JOIN LATERAL (
        SELECT CASE WHEN p.trigger_step_id IS NULL OR served.def#>>'{trigger,id}' = p.trigger_step_id
            THEN served.def->'trigger'
            ELSE (SELECT t FROM jsonb_array_elements(
                CASE WHEN jsonb_typeof(served.def->'triggers') = 'array'
                    THEN served.def->'triggers' ELSE '[]'::jsonb END) AS t
                WHERE t->>'id' = p.trigger_step_id LIMIT 1)
        END AS t OFFSET 0
    ) entry`;
const DETAIL_COLUMNS = `a.organization_id, a.project_id,
    a.definition_json#>>'{trigger,id}' AS primary_step_id,
    a.version, a.definition_json, a.live_definition_json,
    ${PENDING_CHANGES_SQL} AS pending_changes`;

/**
 * The directory of production pages, or the pages of ONE form editor.
 * Keep the tenant boundary and the legacy owner fallback on both reads.
 * The definition, revision and publish facts must be one database snapshot.
 * @param {string | null} organizationId
 * @param {string} userId
 * @param {string} [automationId]
 */
async function listFormPagesForOrg(organizationId, userId, automationId) {
    await initDB();
    const detail = automationId !== undefined;
    const scope = organizationId ? 'COALESCE(a.organization_id, u."organizationId") = $1' : 'a.user_id = $1';
    const rows = await getAll(
        `SELECT p.*, a.title, a.description, a.is_active, a.is_draft, a.user_id, a.live_version,
                ${detail ? DETAIL_COLUMNS : DIRECTORY_TRIGGER}
           FROM automation_form_pages p
           JOIN automations a ON a.id = p.automation_id
           JOIN users u ON u.id = a.user_id
           ${detail ? '' : DIRECTORY_JOIN}
          WHERE ${scope} ${detail ? 'AND p.automation_id = $2' : ''}
            AND a.deleted_at IS NULL AND p.is_test = FALSE
          ORDER BY p.created_at DESC, p.id`,
        detail ? [organizationId || userId, automationId] : [organizationId || userId],
    );
    return rows.map(r => {
        // Use the editor's normal mapper, including its repairs of older
        // definitions. The page token is never the identity of a workflow.
        const a = detail ? rowToAutomation({ ...r, id: r.automation_id }) : null;
        return {
            ...rowToPage(r),
            // The primary entry can have an old, explicit id as well as the
            // normal NULL binding. Only a distinct id is a second form.
            triggerStepId: r.trigger_step_id === r.primary_step_id ? null : r.trigger_step_id ?? null,
            title: r.title || null,
            description: r.description || null,
            isActive: !!r.is_active,
            isDraft: !!r.is_draft,
            userId: r.user_id,
            definition: a ? a.definition : r.definition_json,
            liveVersion: r.live_version ?? null,
            ...(a ? {
                organizationId: a.organizationId,
                projectId: a.projectId,
                liveDefinition: r.live_definition_json ?? null,
                version: a.version,
                pendingChanges: a.pendingChanges ?? 0,
                draftRevision: draftRevision(a),
            } : {}),
        };
    });
}

/**
 * Who a form belongs to: its owner, and their organisation.
 *
 * Used to decide whether a signed-in caller may open it now that forms are not
 * public. Same scoping rule as listFormPagesForOrg, and the same COALESCE for
 * the same reason (see the note there): the automation's own organisation when it
 * has one, the OWNER's for every row created before that column started being
 * written. Returns null for an unknown token, which the caller answers as 404.
 * @param {string} id
 */
async function formPageAudience(id) {
    await initDB();
    const row = await getOne(
        `SELECT a.user_id, COALESCE(a.organization_id, u."organizationId") AS organization_id,
                p.audience, p.shared_groups, p.shared_user_ids
           FROM automation_form_pages p
           JOIN automations a ON a.id = p.automation_id
           JOIN users u ON u.id = a.user_id
          WHERE p.id = $1`,
        [id],
    );
    if (!row) return null;
    return {
        userId: row.user_id,
        organizationId: row.organization_id || null,
        audience: AUDIENCES.includes(row.audience) ? row.audience : 'org',
        sharedGroups: idList(row.shared_groups),
        sharedUserIds: idList(row.shared_user_ids),
    };
}

/**
 * The page for a form trigger, made if it is not there yet: the page exists for
 * as long as the trigger does (provisioning it from a builder panel published
 * the form as a side effect of opening that panel). Minting early costs
 * nothing: loadForm 404s while the automation is a draft or inactive. Never a
 * test link's row.
 * @param {string} automationId
 * @param {string | null} [triggerStepId]
 */
async function ensureFormPage(automationId, triggerStepId = null) {
    await initDB();
    const existing = await getOne(
        `SELECT * FROM automation_form_pages
          WHERE automation_id = $1 AND trigger_step_id IS NOT DISTINCT FROM $2 AND is_test = FALSE`,
        [automationId, triggerStepId],
    );
    if (existing) return rowToPage(existing);
    return createFormPage(automationId, triggerStepId);
}

/**
 * Replace a form page with a fresh token, keeping its trigger binding. The old
 * URL stops working the instant this returns — the URL *is* the credential, so
 * there is nothing else to rotate.
 * @param {string} id
 * @param {string} automationId
 */
async function rotateFormPage(id, automationId) {
    await initDB();
    const existing = await getOne('SELECT * FROM automation_form_pages WHERE id = $1 AND automation_id = $2 AND is_test = FALSE', [id, automationId]);
    if (!existing) return null;
    await run(`DELETE FROM automation_form_pages WHERE id = $1`, [id]);
    // A new token, the same audience: rotating the link is not un-sharing.
    const prev = /** @type {NonNullable<ReturnType<typeof rowToPage>>} */ (rowToPage(existing));
    return createFormPage(automationId, existing.trigger_step_id ?? null, {
        audience: prev.audience, sharedGroups: prev.sharedGroups, sharedUserIds: prev.sharedUserIds,
    });
}

// ── Upload ledger ─────────────────────────────────────

/** @param {UploadRow | null} r */
function rowToUpload(r) {
    if (!r) return null;
    return {
        id: r.id,
        formPageId: r.form_page_id,
        storageKey: r.storage_key,
        filename: r.filename,
        mimeType: r.mime_type,
        size: Number(r.size_bytes || 0),
        scanned: !!r.scanned,
        createdAt: r.created_at,
        expiresAt: r.expires_at ?? null,
        claimedAt: r.claimed_at ?? null,
    };
}

/**
 * Only called AFTER a clean scan — an unscanned blob never gets a row.
 * @param {string} formPageId
 * @param {{ storageKey: string, filename: string, mimeType: string, size: number,
 *     field?: string, visitorId?: string | null, sessionId?: string | null }} file
 * @param {import('./formUploadClaims.mts').UploadQuota} [quota]
 */
async function recordFormUpload(formPageId, { storageKey, filename, mimeType, size, field, visitorId = null, sessionId }, quota) {
    await initDB();
    const hash = field ? questionHash(formPageId, field, { visitorId, sessionId }) : null;
    const id = crypto.randomBytes(18).toString('hex');
    await withTransaction(async db => {
        if (quota) await ensureUploadRoom(db, formPageId, size, quota);
        await db.query(
            `INSERT INTO automation_form_uploads (id, form_page_id, storage_key, filename, mime_type, size_bytes, scanned, expires_at, question_hash)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, NOW() + ($7::bigint * INTERVAL '1 millisecond'), $8)`,
            [id, formPageId, storageKey, filename, mimeType, size, UPLOAD_TTL_MS, hash]);
    });
    return { id, formPageId, storageKey, filename, mimeType, size };
}

/**
 * @param {string} id
 * @param {string} formPageId
 */
async function getFormUpload(id, formPageId) {
    await initDB();
    // Scoped to the page: a token for form A can never claim a file uploaded
    // through form B.
    return rowToUpload(await getOne('SELECT * FROM automation_form_uploads WHERE id = $1 AND form_page_id = $2', [id, formPageId]));
}

/**
 * Read only the clean, unexpired files supplied by this person for these
 * questions. A builder test starts directly and must claim the batch now.
 * Hosted forms bind the batch to their queued work in acceptFormWork.
 * @param {string} pageId
 * @param {import('./formUploadClaims.mts').UploadAnswer[]} files
 * @param {import('./formUploadClaims.mts').UploadScope & { immediate?: boolean }} scope
 */
async function prepareFormUploads(pageId, files, scope) {
    await initDB();
    const ids = files.map(f => f.fileId);
    const rows = await getAll(
        `SELECT * FROM automation_form_uploads
          WHERE form_page_id = $1 AND id = ANY($2::text[]) AND scanned
            AND claimed_at IS NULL AND expires_at > clock_timestamp()`, [pageId, ids]);
    const byId = new Map(rows.map(row => [row.id, row]));
    const available = files.map(({ fileId, field }) => {
        const row = byId.get(fileId);
        byId.delete(fileId);
        return row?.question_hash === questionHash(pageId, field, scope) ? rowToUpload(row) : null;
    });
    if (scope.immediate && available.every(Boolean)) {
        await withTransaction(db => claimUploadIds(db, pageId, ids));
    }
    return available;
}

/**
 * Bytes + count uploaded through one form inside a window — the anonymous quota.
 * @param {string} formPageId
 * @param {number} windowMs
 */
async function formUploadUsage(formPageId, windowMs) {
    await initDB();
    const r = await getOne(
        `SELECT COUNT(*)::int AS files, COALESCE(SUM(size_bytes), 0)::bigint AS bytes
           FROM automation_form_uploads
          WHERE form_page_id = $1 AND created_at > NOW() - ($2::bigint * INTERVAL '1 millisecond')`,
        [formPageId, windowMs],
    );
    return { files: Number(r?.files || 0), bytes: Number(r?.bytes || 0) };
}

/**
 * Expired, never-claimed uploads — the caller deletes the blobs, then the rows.
 * @param {number} [limit]
 */
async function listExpiredFormUploads(limit = 200) {
    await initDB();
    const rows = await getAll(
        `SELECT * FROM automation_form_uploads
          WHERE claimed_at IS NULL AND expires_at IS NOT NULL AND expires_at < NOW()
          ORDER BY expires_at LIMIT $1`,
        [limit],
    );
    return rows.map((r) => /** @type {NonNullable<ReturnType<typeof rowToUpload>>} */ (rowToUpload(r))); // a selected row maps, never to null
}

/** @param {string[]} ids */
async function deleteFormUploads(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return 0;
    await initDB();
    const { rowCount } = await run(`DELETE FROM automation_form_uploads WHERE id = ANY($1::text[]) AND claimed_at IS NULL`, [ids]);
    return rowCount;
}

// Test links: their own rows, so the SQL lives beside (formTestPageStore.mts).
const testPages = makeFormTestPageStore({ query: (sql, params) => run(sql, params) }, {
    ready: initDB, toPage: (row) => rowToPage(/** @type {PageRow} */ (/** @type {unknown} */ (row))), newToken: () => crypto.randomBytes(24).toString('hex'),
});

module.exports = {
    ...testPages,
    ...sessions,
    UPLOAD_TTL_MS,
    reserveFormReceipt,
    releaseFormReceipt,
    createFormPage,
    getFormPage,
    getFormPagesForAutomation,
    listFormPagesForOrg,
    formPageAudience,
    setFormPageAudience,
    ensureFormPage,
    touchFormPage,
    deleteFormPage,
    rotateFormPage,
    recordFormUpload,
    getFormUpload,
    prepareFormUploads,
    formUploadUsage,
    listExpiredFormUploads,
    deleteFormUploads,
};
