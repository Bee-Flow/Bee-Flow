// @typecheck strict
/**
 * Feedback API Routes — Submit and query user feedback on AI responses
 *
 * ── What a caller may send ──────────────────────────────────────────
 *
 * Every body and query below is `.strict()`. The reads are filters, and a
 * filter that is silently dropped is not "no filter" to the person asking:
 * `?raitng=down` answered with EVERY rating to someone looking for the
 * complaints, and `?rating=Down` with none at all — which reads as "nobody
 * complained". A date the database could not parse was a 500, and `/org`
 * handed `limit` to SQL unclamped (and `?limit=abc` as NaN: another 500).
 *
 * The POST keeps the two `source` words the dashboards know ('agent',
 * 'direct'); any other spelling was stored as a third one that no tab groups
 * on. `conversationSnapshot` stays open inside: it is the conversation as the
 * client holds it, stored verbatim when the person chose to attach it. The
 * schema asks only that it be a list of messages.
 *
 * `messageId` is REQUIRED. A rating's row id is conversation + message +
 * person (feedbackStore.saveFeedback), written with ON CONFLICT DO UPDATE, so
 * a rating without a message id filed every answer of that conversation under
 * the same `…_none_…` row: rating a second answer silently REPLACED the first
 * rating, comment and snapshot included. Both clients always name the message
 * (the web its id or `msg-<index>`, the phone its id).
 *
 * A rating's comment and attached conversation are stored under the
 * organisation's encryption for message content (core/feedback/sealedText.mts)
 * and the conversation goes after the retention (core/feedback/retention.mts).
 *
 * ── Report a problem (/report, /reports) ──────────────────────────────────
 *
 * A member's report to their own organisation's administrators, on every plan
 * (core/feedback/problemReports.mts). The administrators read and triage them
 * in the admin dashboard; nothing of a report leaves Bee Flow.
 */

const express = require('express');
const feedbackStore = require('../stores/feedbackStore');
// Imported from auth/permissions rather than the ../auth barrel: the barrel
// also pulls in every auth router (and their module-scope timers), which a
// route module does not need and which keeps test processes alive.
const permissions = require('../auth/permissions');
const { resolveUserOrgIds, requireAuth, requireSuperAdmin } = permissions;
const { createMonitoringOrg, coveredScope } = require('./monitoringOrg.mts');
const userStore = require('../stores/userStore');
const { getAll } = require('../db');
const log = require('../telemetry/log');
const { validate } = require('../core/http/validate');
const { z, typeError } = require('../utils/zod');
const { worded, choice } = require('../core/http/schemaParts');
const { withPersonColumn } = require('../core/privacy/personColumn');
const { HttpError } = require('../core/http/errors');
const { perUserRateLimit } = require('../utils/perUserRateLimit');
const sealedText = require('../core/feedback/sealedText.mts');
const problemReports = require('../core/feedback/problemReports.mts');

const router = express.Router();

/**
 * The advanced-monitoring capability, applied per route rather than at the
 * mount.
 *
 * It used to gate the whole router, which meant a user on any plan below
 * enterprise got a 403 when they tried to rate an answer — so the one channel
 * by which someone could tell this product it had been wrong existed only for
 * the customers least likely to need it. Reading OTHER people's feedback is
 * genuinely an advanced-monitoring feature; leaving your own is not.
 *
 * It runs AFTER the identity check on every route below, never before. Whether
 * you are allowed to see other tenants' data does not depend on what your
 * organisation pays, and answering an org admin's request for the cross-tenant
 * list with "your plan does not include this" — or, when the entitlement lookup
 * itself is unavailable, with a 503 — tells them the wrong thing and hides a
 * refusal behind an outage.
 */
/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const requireAdvancedMonitoring = (req, res, next) =>
    require('../core/entitlements/entitlements')
        .requireCapability('advanced_usage_monitoring')(req, res, next);

// Upper bound on both lists. Without it a single request can pull the whole
// table — and on /org, every conversation snapshot the organisation holds.
const MAX_FEEDBACK_LIMIT = 500;
const DEFAULT_FEEDBACK_LIMIT = 200;

/**
 * An id as the chat holds it: text, or a number the store keeps as text.
 * @param {unknown} v
 */
const asIdText = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : v);
const idText = (/** @type {string} */ message) => z.preprocess(asIdText, worded(message).trim().max(200, message));
/** The same, where leaving it out — or sending it empty — is not an option. */
const requiredIdText = (/** @type {string} */ message) => z.preprocess(asIdText, worded(message).trim().min(1, message).max(200, message));

const RATING_TEXT = 'rating must be "up" or "down"';
const SOURCE_TEXT = 'source is "agent" or "direct".';
const rating = () => z.enum(['up', 'down'], { error: () => RATING_TEXT });
const source = () => z.enum(['agent', 'direct'], { error: () => SOURCE_TEXT });

/** A moment, handed to the database as ISO text rather than as a string it has to guess at. */
const moment = (/** @type {string} */ name) => {
    const text = `${name} is a date, like 2026-09-01T00:00:00Z.`;
    return worded(text).refine((v) => !Number.isNaN(Date.parse(v)), text)
        .transform((v) => new Date(v).toISOString()).optional();
};

const SNAPSHOT_TEXT = 'conversationSnapshot is the list of messages in the conversation.';
const MESSAGE_TEXT = 'Say which message the rating is for (messageId).';
const FeedbackBody = z.object({
    conversationId: idText('conversationId is the id of the conversation.').nullish(),
    // Required: without it every rating in the conversation shares one row.
    messageId: requiredIdText(MESSAGE_TEXT),
    agentId: idText('agentId is the id of the agent.').nullish(),
    agentName: worded('agentName is text.').nullish(),
    model: worded('model is the id of a model.').nullish(),
    modelTier: worded('modelTier is the name of a model tier.').nullish(),
    rating: rating(),
    comment: worded('A comment is text.').nullish(),
    source: source().optional(),
    conversationSnapshot: z.array(
        z.record(z.string(), z.unknown(), { error: typeError({ invalid: SNAPSHOT_TEXT }) }),
        { error: typeError({ invalid: SNAPSHOT_TEXT }) },
    ).nullish(),
}, { error: typeError({ required: RATING_TEXT, invalid: RATING_TEXT }) }).strict();

const LIMIT_TEXT = `limit is a whole number from 1 to ${MAX_FEEDBACK_LIMIT}.`;
const RangeQuery = z.object({ startDate: moment('startDate'), endDate: moment('endDate') }).strict();
const ListQuery = RangeQuery.extend({
    rating: rating().optional(),
    agentId: idText('agentId is the id of the agent.').optional(),
    source: source().optional(),
    // Clamped rather than refused above the cap: a page size is a request, and
    // the answer to "more than that" is the most there is.
    limit: z.coerce.number({ error: typeError({ invalid: LIMIT_TEXT }) }).int(LIMIT_TEXT).min(1, LIMIT_TEXT)
        .transform((n) => Math.min(n, MAX_FEEDBACK_LIMIT)).optional(),
    // /org only: names instead of pseudonyms, after an access-audit row.
    reveal: choice(['true', 'false'], 'reveal is true or false.').optional(),
}).strict();
// /org only: a platform admin's choice of organisation (routes/monitoringOrg.mts).
// The instance-wide routes do not take it: a filter they ignored would read as applied.
const orgChoice = { orgId: idText('orgId is the id of an organisation.').optional() };
const OrgRangeQuery = RangeQuery.extend(orgChoice).strict();
const OrgListQuery = ListQuery.extend(orgChoice).strict();

// ── Report a problem ────────────────────────────────────────────────────────
const REPORT_COMMENT_TEXT = 'Say what you were trying to do (comment), in at most 4000 characters.';
const REPORT_MESSAGES_TEXT = 'conversation is the list of messages, each with a role and its text.';
const REFERENCE_TEXT = 'correlationIds are reference numbers: letters, digits and dashes.';
/** A reference number as the server hands it out: letters, digits and dashes (string checks, no pattern). */
const isReference = (/** @type {string} */ v) => v.length > 0 && v.length <= 80
    && [...v].every((c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-');
const ReportBody = z.object({
    comment: worded(REPORT_COMMENT_TEXT).trim().min(1, REPORT_COMMENT_TEXT).max(4000, REPORT_COMMENT_TEXT),
    conversationId: idText('conversationId is the id of the conversation.').nullish(),
    conversation: z.array(z.object({
        role: worded(REPORT_MESSAGES_TEXT).max(20, REPORT_MESSAGES_TEXT),
        content: worded(REPORT_MESSAGES_TEXT).max(100_000, REPORT_MESSAGES_TEXT),
        timestamp: z.union([z.string().max(40), z.number()]).nullish(),
    }).strict(), { error: typeError({ invalid: REPORT_MESSAGES_TEXT }) }).max(200, REPORT_MESSAGES_TEXT).nullish(),
    correlationIds: z.array(worded(REFERENCE_TEXT).refine(isReference, REFERENCE_TEXT), { error: typeError({ invalid: REFERENCE_TEXT }) }).max(10, REFERENCE_TEXT).nullish(),
    screen: worded('screen is the address of the page.').max(200, 'screen is the address of the page.').nullish(),
    agentId: idText('agentId is the id of the agent.').nullish(),
    agentName: worded('agentName is text.').max(200, 'agentName is text.').nullish(),
    model: worded('model is the id of a model.').max(200, 'model is the id of a model.').nullish(),
    timings: z.array(z.object({
        stage: worded('A timing names its step (stage).').max(40, 'A timing names its step (stage).'),
        ms: z.number({ error: typeError({ invalid: 'A timing is a number of milliseconds (ms).' }) }).min(0).max(86_400_000),
    }).strict()).max(20, 'At most 20 timings.').nullish(),
}, { error: typeError({ required: REPORT_COMMENT_TEXT, invalid: REPORT_COMMENT_TEXT }) }).strict();
const STATUS_TEXT = 'status is "new", "looking" or "solved".';
const reportStatus = () => choice(['new', 'looking', 'solved'], STATUS_TEXT);
const ReportListQuery = z.object({ status: reportStatus().optional(), ...orgChoice }).strict();
const ReportParams = z.object({ id: requiredIdText('id is the id of a report.') }).strict();
const ReportOrgQuery = z.object(orgChoice).strict();
const ReportStatusBody = z.object({ status: reportStatus() }, { error: typeError({ required: STATUS_TEXT, invalid: STATUS_TEXT }) }).strict();
// Reports per member per hour: enough for a bad day, not for a script.
const reportLimiter = perUserRateLimit({ windowMs: 60 * 60 * 1000, max: 20, name: 'problem-report' });

/**
 * Request after validate({ query: ListQuery }): `limit` is already a clamped number.
 * `scopedOrgId` is set by requireOwnOrgAdmin.
 * @typedef {import('express').Request<{}, any, any, { startDate?: string, endDate?: string, rating?: string, agentId?: string, source?: string, limit?: number, reveal?: string }> & { scopedOrgId?: string }} FeedbackListReq
 */
/**
 * @typedef {import('express').Request<{}, any, any, { startDate?: string, endDate?: string }> & { scopedOrgId?: string }} FeedbackRangeReq
 */

// The organisation the /org routes read (routes/monitoringOrg.mts): an
// organisation admin's home organisation, or for a platform admin `?orgId`,
// else the organisation on their own record.
// Refusals go to the terminal error handler as HttpError.
const monitoringOrg = createMonitoringOrg({
    resolveAdminOrgId: (/** @type {import('express').Request} */ req) => permissions.resolveAdminOrgId(req),
    getUser: (/** @type {string} */ userId) => userStore.getUser(userId),
});

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function requireOwnOrgAdmin(req, res, next) {
    if (!req.session?.user) return res.status(401).json({ error: 'Unauthorized' });
    try {
        req.scopedOrgId = await monitoringOrg.monitoringOrgId(req);
    } catch (err) {
        return next(err);
    }
    next();
}

/** The `scope` block of a summary: one organisation, or every one. @param {string | null} orgId */
const scopeOf = (orgId) => coveredScope(orgId, !orgId, (id) => userStore.getOrganization(id));

// Best-effort lookup of the concrete model + agent_name used for the most
// recent assistant call in this conversation. Lets us surface the actual
// resolved model in the feedback UI when the agent is configured with a
// tier (e.g. tier:auto). Returns { model, agent_name } or {}.
/** @param {string | null | undefined} conversationId */
async function lookupConversationContext(conversationId) {
    if (!conversationId) return {};
    try {
        const rows = await getAll(
            `SELECT model, agent_name FROM ai_usage_log
             WHERE conversation_id = $1 AND tool_name IS NULL
             ORDER BY timestamp DESC LIMIT 1`,
            [conversationId]
        );
        return rows?.[0] || {};
    } catch (_) { return {}; }
}

/** The AAD of a sealed field of a rating row. @param {string} id @param {'comment' | 'snapshot'} field */
const feedbackAad = (id, field) => `bffeedback:v1:${id}:${field}`;

/** Refused because nothing may be stored in the clear where the organisation encrypts. */
const notSaved = () => new HttpError(503, 'NOT_SAVED', 'This could not be saved right now because the encryption key could not be loaded. Nothing was sent. Try again in a moment.');

/**
 * @param {string} id
 * @param {import('../core/feedback/sealedText.mts').SealOwner} owner
 * @param {string | null} comment
 * @param {string | null} snapshot  the conversation as JSON text
 */
async function sealFeedback(id, owner, comment, snapshot) {
    try {
        return {
            comment: await sealedText.sealText(comment, owner, feedbackAad(id, 'comment')),
            snapshot: await sealedText.sealText(snapshot, owner, feedbackAad(id, 'snapshot')),
        };
    } catch (err) {
        if (err instanceof sealedText.SealUnavailableError) throw notSaved();
        throw err;
    }
}

/**
 * Rating rows with their comment and conversation opened (null where they cannot be).
 * @param {Record<string, any>[]} rows
 */
async function openFeedbackRows(rows) {
    const out = [];
    const keys = sealedText.requestSealDeps();
    for (const r of rows) {
        const owner = { userId: r.user_id || null, orgId: r.organization_id || null };
        out.push({
            ...r,
            comment: await sealedText.openText(r.comment, owner, feedbackAad(r.id, 'comment'), keys),
            conversation_snapshot: await sealedText.openText(r.conversation_snapshot, owner, feedbackAad(r.id, 'snapshot'), keys),
        });
    }
    return out;
}

// POST / — submit feedback
// requireAuth: the handler already assumes a session (it resolves userId and
// the owning org from it), and without a gate anyone could write rows —
// including an arbitrary conversationSnapshot — into the table the operator
// dashboard reads.
router.post('/', requireAuth, validate({ body: FeedbackBody }), async (req, res) => {
    const {
        conversationId, messageId, agentId, agentName,
        model, modelTier,
        rating, comment, source, conversationSnapshot,
    } = req.body;

    const userId = req.session?.user?.id || /** @type {string | undefined} */ (req.session?.user?.username) || null;
    // Resolve org from user's groups
    const orgIds = await resolveUserOrgIds(req);
    const organizationId = orgIds && orgIds.size > 0 ? Array.from(orgIds)[0] : null;

    // Backfill: when the frontend doesn't know the concrete model that
    // served the message (typical for tier:auto), look it up from the
    // most recent assistant call on this conversation. agent_name is
    // also pulled from there if the client didn't send it.
    let resolvedModel = model || null;
    let resolvedAgentName = agentName || null;
    if (!resolvedModel || !resolvedAgentName) {
        const ctx = await lookupConversationContext(conversationId);
        if (!resolvedModel) resolvedModel = ctx.model || null;
        if (!resolvedAgentName) resolvedAgentName = ctx.agent_name || null;
    }

    // The comment and the conversation are stored under the organisation's encryption for message content.
    const rowId = feedbackStore.feedbackRowId({ conversationId, messageId, userId });
    const owner = { userId, orgId: organizationId };
    const sealed = await sealFeedback(rowId, owner, comment || null, conversationSnapshot ? JSON.stringify(conversationSnapshot) : null);

    const result = await feedbackStore.saveFeedback({
        conversationId,
        messageId,
        agentId,
        agentName: resolvedAgentName,
        model: resolvedModel,
        modelTier: modelTier || null,
        userId,
        organizationId,
        rating,
        comment: sealed.comment,
        source: source || 'agent',
        conversationSnapshot: sealed.snapshot,
    });

    res.json({ ok: true, id: result.id });
});

// GET / — list feedback across ALL tenants (platform operator only).
//
// This is not merely "admin": getFeedback() is `SELECT * FROM message_feedback`
// with no tenant predicate, and the rows carry conversation_snapshot — the
// verbatim, unencrypted text of every message in the conversation the user
// chose to attach. Until this gate existed the route was reachable
// unauthenticated, so the org-scoped siblings below (which DO filter) were the
// only protected path. Org admins belong on /org, not here.
router.get('/', requireSuperAdmin, requireAdvancedMonitoring, validate({ query: ListQuery }), /** @param {FeedbackListReq} req */ async (req, res) => {
    const { startDate, endDate, rating, agentId, source, limit } = req.query;
    const data = await feedbackStore.getFeedback(
        { startDate, endDate, rating, agentId, source },
        limit ?? DEFAULT_FEEDBACK_LIMIT
    );
    res.json(await openFeedbackRows(Array.isArray(data) ? data : []));
});

// GET /summary — aggregated stats across ALL tenants (platform operator only).
router.get('/summary', requireSuperAdmin, requireAdvancedMonitoring, validate({ query: RangeQuery }), /** @param {FeedbackRangeReq} req */ async (req, res) => {
    const { startDate, endDate } = req.query;
    const data = await feedbackStore.getFeedbackSummary({ startDate, endDate });
    res.json({ ...data, scope: await scopeOf(null) });
});

// ── Org-scoped endpoints ───────────────────────────────────────────────────
// These mirror GET / and GET /summary but force-inject the caller's own
// organization_id into the filter, so org admins only see their org's data.

// Enriches a feedback row's conversation_snapshot with per-assistant-message
// duration_ms and model, sourced from ai_usage_log. Pairing is by position:
// the Nth non-tool ai_usage_log row for the conversation maps to the Nth
// assistant message in the snapshot. This is fragile if rows are missing on
// either side, so we only annotate when counts align — otherwise we leave
// snapshot messages untouched.
/** @param {Record<string, any>[]} rows */
async function enrichSnapshotsWithUsage(rows) {
    const conversationIds = Array.from(new Set(
        rows.map(r => r.conversation_id).filter(Boolean)
    ));
    if (conversationIds.length === 0) return rows;

    let usageRows = [];
    try {
        usageRows = await getAll(
            `SELECT conversation_id, model, duration_ms, timestamp
             FROM ai_usage_log
             WHERE conversation_id = ANY($1::text[]) AND tool_name IS NULL
             ORDER BY conversation_id, timestamp ASC`,
            [conversationIds]
        );
    } catch (e) {
        // Best-effort: if usage log lookup fails, return raw rows.
        log.error('[Feedback API] enrich lookup failed:', e.message);
        return rows;
    }

    const byConv = new Map();
    for (const u of usageRows) {
        if (!byConv.has(u.conversation_id)) byConv.set(u.conversation_id, []);
        byConv.get(u.conversation_id).push(u);
    }

    return rows.map(r => {
        if (!r.conversation_snapshot) return r;
        let snap;
        try {
            snap = typeof r.conversation_snapshot === 'string'
                ? JSON.parse(r.conversation_snapshot)
                : r.conversation_snapshot;
        } catch {
            return r;
        }
        if (!Array.isArray(snap)) return r;

        const usage = byConv.get(r.conversation_id) || [];
        let assistantIdx = 0;
        const annotated = snap.map(msg => {
            if (msg.role !== 'assistant') return msg;
            const u = usage[assistantIdx++];
            if (!u) return msg;
            return {
                ...msg,
                duration_ms: msg.duration_ms ?? u.duration_ms ?? null,
                model: msg.model || u.model || null,
            };
        });
        return { ...r, conversation_snapshot: JSON.stringify(annotated) };
    });
}

// GET /org — list feedback for the caller's organisation
router.get('/org', requireOwnOrgAdmin, requireAdvancedMonitoring, validate({ query: OrgListQuery }), /** @param {FeedbackListReq} req */ async (req, res) => {
    const { startDate, endDate, rating, agentId, source, limit } = req.query;
    const data = await feedbackStore.getFeedback(
        { startDate, endDate, rating, agentId, source, organizationId: req.scopedOrgId },
        limit ?? DEFAULT_FEEDBACK_LIMIT
    );
    const enriched = await enrichSnapshotsWithUsage(await openFeedbackRows(Array.isArray(data) ? data : []));
    // People are pseudonymous (the Adoption labels) unless the admin reveals them, audited first.
    const people = await withPersonColumn(enriched, {
        orgId: String(req.scopedOrgId), actorId: String(req.session?.user?.id),
        reveal: req.query.reveal === 'true', startDate, endDate,
    });
    res.json(people);
});

// GET /org/summary — aggregated stats for the caller's organisation
router.get('/org/summary', requireOwnOrgAdmin, requireAdvancedMonitoring, validate({ query: OrgRangeQuery }), /** @param {FeedbackRangeReq} req */ async (req, res) => {
    const { startDate, endDate } = req.query;
    const data = await feedbackStore.getFeedbackSummary({
        startDate, endDate, organizationId: req.scopedOrgId,
    });
    res.json({ ...data, scope: await scopeOf(req.scopedOrgId || null) });
});

// ── Report a problem ────────────────────────────────────────────────────────

/**
 * The organisation a member's report goes to: their own.
 * @param {import('express').Request} req
 */
async function reporterOrgId(req) {
    const orgIds = await resolveUserOrgIds(req);
    const orgId = orgIds && orgIds.size > 0 ? Array.from(orgIds)[0] : null;
    if (!orgId) throw new HttpError(400, 'NO_ORGANISATION', 'Your account is not part of an organisation, so there is no administrator to send this to.');
    return String(orgId);
}

/** The organisation an administrator's report routes read. @param {import('express').Request & { scopedOrgId?: string }} req */
function reportsOrgId(req) {
    if (!req.scopedOrgId) throw new HttpError(400, 'CHOOSE_ORGANISATION', 'Choose an organisation to see its reports.');
    return String(req.scopedOrgId);
}

// POST /report — a member reports a problem to their own administrators (every plan).
router.post('/report', requireAuth, reportLimiter, validate({ body: ReportBody }), async (req, res) => {
    const userId = String(req.session?.user?.id || '');
    const orgId = await reporterOrgId(req);
    try {
        const { id } = await problemReports.submitReport({ orgId, userId, input: req.body }, problemReports.serverReportDeps());
        res.status(201).json({ ok: true, id });
    } catch (err) {
        if (err instanceof sealedText.SealUnavailableError) throw notSaved();
        throw err;
    }
});

// GET /reports — the organisation's reports, newest first, and how long the Privacy Shield takes (every plan).
router.get('/reports', requireOwnOrgAdmin, validate({ query: ReportListQuery }), async (req, res) => {
    const status = /** @type {'new' | 'looking' | 'solved' | undefined} */ (req.query.status);
    res.json(await problemReports.listReports(reportsOrgId(req), status, problemReports.serverReportDeps()));
});

// GET /reports/:id/conversation — the conversation the member attached, while it is kept.
router.get('/reports/:id/conversation', requireOwnOrgAdmin, validate({ params: ReportParams, query: ReportOrgQuery }), async (req, res) => {
    const messages = await problemReports.reportConversation(reportsOrgId(req), String(req.params.id), problemReports.serverReportDeps());
    if (!messages) throw new HttpError(404, 'NOT_FOUND', 'This report has no attached conversation (any more).');
    res.json({ messages });
});

// PATCH /reports/:id — new, looking or solved; the member is told when it is solved.
router.patch('/reports/:id', requireOwnOrgAdmin, validate({ params: ReportParams, query: ReportOrgQuery, body: ReportStatusBody }), async (req, res) => {
    const row = await problemReports.setReportStatus(reportsOrgId(req), String(req.params.id), req.body.status, problemReports.serverReportDeps());
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'There is no such report in this organisation.');
    res.json({ ok: true, status: row.status });
});

module.exports = router;
