// @typecheck strict
/**
 * Answers coming in: the first submission (POST /form/:token) and a later
 * page's answers on a multi-page form (POST /form/:token/s/:sid). Both claim
 * their uploads and read their picks through the same functions, and both
 * hand the work to the same per-automation queue (automation/formQueue.js).
 */

const automationStore = require('../../../stores/automationStore');
const { verifyCsrf } = require('../../../auth/publicShareToken');
const { matchesPage } = require('./pageToken.mts');
const { normalizeFields, coerceSubmission } = require('../../../automation/formTriggerContract');
const { describeClaimedUpload } = require('../../../automation/formUploadText');
const formQueue = require('../../../automation/formQueue');
const { acceptSubmission, profileForFound, submissionErrors } = require('../../../automation/formSubmission.mts');
const { privateHeaders, loadForm, loadSession, pendingPageFor, PUBLIC_FORMS_ENABLED } = require('./access');
const { visitorLimiter, tokenLimiter, sessionLimiter, contentLengthGuard } = require('./limits');
const { resolvePicks } = require('./picks');
const { friendly } = require('./friendly');
const { bestEffort } = require('../../../utils/bestEffort');

// Bots post the instant the DOM exists. A human needs at least a couple of
// seconds. Both this and the honeypot answer 200 — never a 4xx that tells the
// bot which signal caught it.
const MIN_FORM_AGE_MS = 2000;
const HONEYPOT_FIELD = 'website_url';

/**
 * Only a durably accepted page is a duplicate. A validation failure, busy
 * queue or database error must leave this page's nonce available for retry.
 * @param {NonNullable<Awaited<ReturnType<typeof loadForm>>>} found
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {() => Promise<import('../../../automation/formQueue').Prepared | null>} prepare
 */
async function queueOnce(found, req, res, prepare) {
    const { nonce, csrf } = req.body || {};
    const valid = typeof nonce === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(nonce);
    const result = valid ? await automationStore.reserveFormReceipt({
        token: found.token, sessionId: String(req.params.sid || ''), visitorId: found.visitorId, nonce, csrf,
    }) : null;
    if (result?.state === 'received') {
        return res.status(200).json({ accepted: true, duplicate: true, ...(result.sessionId ? { sessionId: result.sessionId } : {}) });
    }
    if (result?.state === 'busy') {
        return res.status(409).json({ code: 'form_submitting', error: 'The first request is still being processed. Please try again in a moment.' });
    }
    const receipt = result?.receipt;
    let submitted = false;
    try {
        submitted = await formQueue.accept({ automation: found.automation, prepare, receipt }, res);
    } finally {
        if (!submitted && receipt) {
            await automationStore.releaseFormReceipt(receipt).catch((e) => bestEffort('formPublic:releaseReceipt', e));
        }
    }
    return undefined;
}

/**
 * @param {import('express').Request<{ token: string }>} req
 * @param {import('express').Response} res
 */
async function submitForm(req, res) {
    privateHeaders(res);
    const found = await loadForm(req, res);
    if (!found) return undefined;

    const body = (req.body && typeof req.body === 'object') ? req.body : {};
    if (!matchesPage(String(body.csrf || ''), found)) {
        return res.status(403).json({ error: 'This form expired — reload the page and try again.' });
    }

    // Silent accept for the two bot signals. Answering 400 would tell a
    // scraper exactly which field is the trap; a 200 that runs nothing
    // costs it a submission with no feedback.
    const honeypotFilled = typeof body[HONEYPOT_FIELD] === 'string' && body[HONEYPOT_FIELD].trim() !== '';
    const issuedAt = Number(body.issuedAt || 0);
    const tooFast = Number.isFinite(issuedAt) && issuedAt > 0 && (Date.now() - issuedAt) < MIN_FORM_AGE_MS;
    if (honeypotFilled || tooFast) {
        return res.status(200).json({ accepted: true });
    }

    const errors = submissionErrors(found, body);
    if (errors.length) return res.status(400).json({ error: 'Some answers need attention', fields: errors });
    return queueOnce(found, req, res, async () => {
        const accepted = await acceptSubmission(found, body, {
            userId: found.visitorId,
            userAgent: String(req.get('user-agent') || ''),
            readPicks: (picks, values) => resolvePicks(picks, values, req),
            publicForm: PUBLIC_FORMS_ENABLED,
        }, profileForFound(found));
        if (!accepted.ok) {
            res.status(accepted.status).json(accepted.body);
            return null;
        }
        return { ...accepted, reply: { sessionId: accepted.session.id } };
    });
}

/**
 * POST /form/:token/s/:sid — page N's answers resume the paused run.
 * @param {import('express').Request<{ token: string, sid: string }>} req
 * @param {import('express').Response} res
 */
async function answerPage(req, res) {
    privateHeaders(res);
    const found = await loadForm(req, res);
    if (!found) return undefined;
    const loaded = await loadSession(found, req.params.sid);
    if (!loaded || loaded.expired) return res.status(404).json({ error: 'Not found' });

    const body = (req.body && typeof req.body === 'object') ? req.body : {};
    const submitterId = req.session?.user?.id || null;
    if (!verifyCsrf(String(body.csrf || ''), `${found.token}:${req.params.sid}`)) {
        return res.status(403).json({ error: 'This form expired — reload the page and try again.' });
    }

    // Check for an accepted replay before consulting the next page. A
    // response can be lost even after a new page has replaced this one.
    return queueOnce(found, req, res, async () => {
        const pending = await pendingPageFor(loaded.session);
        if (!pending) {
            res.status(404).json({ error: 'Not found' });
            return null;
        }
        if (!matchesPage(String(body.csrf || ''), found, pending)) {
            res.status(409).json({ code: 'form_page_changed', error: 'This form has moved to another page. Refresh to continue.' });
            return null;
        }
        const { values, files, picks, errors } = coerceSubmission(normalizeFields(pending.form), body);
        if (errors.length) {
            res.status(400).json({ error: 'Some answers need attention', fields: errors });
            return null;
        }
        await resolvePicks(picks, values, req);
        for (const { field, fileId } of files) {
            const claimed = await automationStore.claimFormUpload(fileId, found.token);
            if (!claimed) {
                res.status(400).json({ error: 'Some answers need attention', fields: [{ field, message: 'That file is no longer available — please attach it again.' }] });
                return null;
            }
            values[field] = await describeClaimedUpload(claimed);
        }

        const { session, run, stepId } = pending;
        return {
            session,
            work: { kind: 'resume', parentRunId: run.id, stepId, values: { ...values }, submitterId, ...(session.isTest ? { isTest: true } : {}) },
        };
    });
}

/**
 * POST /form/:token — registered before the session routes.
 * @param {import('express').Router} router
 */
function registerSubmit(router) {
    router.post('/form/:token', visitorLimiter, tokenLimiter, contentLengthGuard, friendly(submitForm, 'submit_failed', 'Could not accept this submission'));
}

/**
 * POST /form/:token/s/:sid — registered LAST, after every session sub-route.
 * @param {import('express').Router} router
 */
function registerResume(router) {
    router.post('/form/:token/s/:sid', visitorLimiter, sessionLimiter, contentLengthGuard, friendly(answerPage, 'submit_failed', 'Could not accept this submission'));
}

module.exports = { registerSubmit, registerResume, MIN_FORM_AGE_MS, HONEYPOT_FIELD };
