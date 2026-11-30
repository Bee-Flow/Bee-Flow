// @typecheck strict
/**
 * "Report a problem" on the feedback router (/api/feedback): a member's report to their own organisation's
 * administrators, on every plan, and the administrators' triage of it (core/feedback/problemReports.mts). Nothing of a
 * report leaves Bee Flow.
 *
 * Mounted by routes/feedback.js on its own router, with the gates it uses: the identity gate, the organisation-admin
 * gate of the /org routes, and the member's organisations.
 *
 * Every body, query and parameter is `.strict()`. The references a client sends are checked with string operations
 * (letters, digits, dashes), never a pattern run over request text.
 */

const { validate } = require('../core/http/validate');
const { z, typeError } = require('../utils/zod');
const { worded, choice } = require('../core/http/schemaParts');
const { HttpError } = require('../core/http/errors');
const { perUserRateLimit } = require('../utils/perUserRateLimit');
const { notSaved } = require('../core/feedback/feedbackSealing.mts');

/**
 * @typedef {import('express').RequestHandler} Handler
 * @typedef {{
 *   requireAuth: Handler,
 *   requireOwnOrgAdmin: Handler,
 *   resolveUserOrgIds: (req: import('express').Request) => Promise<Set<string> | null | undefined>,
 *   sealedText: { SealUnavailableError: new (...args: never[]) => Error },
 *   problemReports: Pick<typeof import('../core/feedback/problemReports.mts'), 'submitReport' | 'listReports' | 'reportConversation' | 'setReportStatus' | 'serverReportDeps'>,
 * }} Deps
 */

/** An id as the chat holds it: text, or a number kept as text. @param {unknown} v */
const asIdText = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : v);
const idText = (/** @type {string} */ message) => z.preprocess(asIdText, worded(message).trim().max(200, message));
const requiredIdText = (/** @type {string} */ message) => z.preprocess(asIdText, worded(message).trim().min(1, message).max(200, message));
// A platform admin's choice of organisation (routes/monitoringOrg.mts).
const orgChoice = { orgId: idText('orgId is the id of an organisation.').optional() };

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
const reportLimiter = () => perUserRateLimit({ windowMs: 60 * 60 * 1000, max: 20, name: 'problem-report' });

/**
 * The organisation a member's report goes to: their own.
 * @param {Deps['resolveUserOrgIds']} resolveUserOrgIds
 * @param {import('express').Request} req
 */
async function reporterOrgId(resolveUserOrgIds, req) {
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

/**
 * Put the report routes on `router`.
 * @param {import('express').Router} router
 * @param {Deps} deps
 */
function mountProblemReports(router, { requireAuth, requireOwnOrgAdmin, resolveUserOrgIds, sealedText, problemReports }) {
    // POST /report — a member reports a problem to their own administrators (every plan).
    router.post('/report', requireAuth, reportLimiter(), validate({ body: ReportBody }), async (req, res) => {
        const userId = String(req.session?.user?.id || '');
        const orgId = await reporterOrgId(resolveUserOrgIds, req);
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
}

module.exports = { mountProblemReports };
