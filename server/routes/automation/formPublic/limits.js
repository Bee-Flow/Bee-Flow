/** @typedef {import('express-serve-static-core').NextFunction} NextFunction */
// @typecheck strict
/**
 * The rate-limit buckets and the body-size gate of the form surface
 * (routes/automation/formPublic.js). One instance of each bucket, shared by
 * every route that names it, so a bucket counts across the whole surface.
 */

const { createHash } = require('node:crypto');
const { perUserRateLimit } = require('../../../utils/perUserRateLimit');
const { envInt } = require('../../../utils/envNumber.mts');

const FORM_RPM_PER_IP = envInt('AUTOMATION_FORM_RPM_PER_IP', 60, { min: 1 });
const FORM_RPM_PER_TOKEN = envInt('AUTOMATION_FORM_RPM_PER_TOKEN', 120, { min: 1 });
const FORM_UPLOAD_RPM = envInt('AUTOMATION_FORM_UPLOAD_RPM', 12, { min: 1 });
// A picker's search box fires on every pause in typing, so its bucket sits
// between the upload bucket and the poll bucket. It is per token AND per
// caller: one person searching hard must not lock a colleague out of the form.
const FORM_PICK_RPM = envInt('AUTOMATION_FORM_PICK_RPM', 40, { min: 1 });
// A polling browser is chatty by design (sub-second while the automation works),
// so its bucket is far wider than the submit buckets.
const FORM_POLL_RPM = envInt('AUTOMATION_FORM_POLL_RPM', 300, { min: 1 });

// A submission body is answers to at most 40 declared fields; 256KB is already
// generous. Files go through the separate upload call, never through here.
const MAX_SUBMISSION_BYTES = 256 * 1024;

// Members who share an office NAT have independent budgets. In anonymous
// mode keep the original per-IP and shared per-form limits. Never put a
// form URL, session credential or account id into a Redis key.
/** @param {import('express').Request} req */
function visitor(req) {
    const user = req.session?.user?.id;
    return user ? `user:${user}` : `ip:${req.ip || 'unknown'}`;
}

/** @param {string} key */
function digest(key) {
    return createHash('sha256').update(key).digest('hex');
}

/** @param {import('express').Request} req */
const perVisitor = req => digest(visitor(req));
/** @param {import('express').Request} req */
const perForm = req => digest(`${visitor(req)}:${req.params.token}`);

const visitorLimiter = perUserRateLimit({ name: 'form-visitor', windowMs: 60_000, max: FORM_RPM_PER_IP, keyFn: perVisitor });
const memberPoll = perUserRateLimit({ name: 'form-status', windowMs: 60_000, max: FORM_POLL_RPM, keyFn: perVisitor });
/** @type {import('express').RequestHandler} */
const pollLimiter = (req, res, next) => (req.session?.user?.id ? memberPoll : visitorLimiter)(req, res, next);
const tokenLimiter = perUserRateLimit({
    name: 'form-page', windowMs: 60_000, max: FORM_RPM_PER_TOKEN,
    keyFn: req => req.session?.user?.id ? perForm(req) : digest(String(req.params.token)),
});
const uploadLimiter = perUserRateLimit({ name: 'form-upload', windowMs: 60_000, max: FORM_UPLOAD_RPM, keyFn: perForm });
const pickLimiter = perUserRateLimit({ name: 'form-pick', windowMs: 60_000, max: FORM_PICK_RPM, keyFn: perForm });
const sessionLimiter = perUserRateLimit({
    name: 'form-session', windowMs: 60_000, max: FORM_POLL_RPM,
    keyFn: req => digest(`${req.session?.user?.id || ''}:${req.params.sid}`),
});
// Turning a result into a Word or PDF file renders a document (a Chromium
// page for the PDF), so it gets a bucket of its own per person rather than
// riding on the 300/min poll budget.
const FORM_EXPORT_RPM = envInt('AUTOMATION_FORM_EXPORT_RPM', 10, { min: 1 });
const exportLimiter = perUserRateLimit({ name: 'form-export', windowMs: 60_000, max: FORM_EXPORT_RPM, keyFn: perVisitor });

// The parser in boot/httpMiddleware also enforces the limit for bodies
// without Content-Length and compressed requests.
/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {NextFunction} next
 */
function contentLengthGuard(req, res, next) {
    const len = Number(req.get('content-length') || 0);
    if (Number.isFinite(len) && len > MAX_SUBMISSION_BYTES) {
        return res.status(413).json({ error: 'That submission is too large' });
    }
    return next();
}

module.exports = {
    MAX_SUBMISSION_BYTES,
    visitorLimiter,
    pollLimiter,
    tokenLimiter,
    uploadLimiter,
    pickLimiter,
    sessionLimiter,
    exportLimiter,
    contentLengthGuard,
};
