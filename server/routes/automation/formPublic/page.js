// @typecheck
/**
 * Before the first submission: the form's render config, one scanned file
 * upload, and an `app_pick` question's search box. The upload and the search
 * also serve a later page of a multi-page form, scoped to the session it is
 * paused on.
 */

const crypto = require('crypto');
const { HttpError } = require('../../../core/http/errors');
const automationStore = require('../../../stores/automationStore');
const storageStore = require('../../../stores/storageStore');
const { uploadGuard, scanBuffer } = require('../../../middleware/uploadGuard');
const { pageToken, matchesPage, uploadScope } = require('../../../usecases/automation/formPageToken.mts');
const { renderConfig, formTriggerFields, normalizeFields, MAX_UPLOAD_MB } = require('../../../automation/formTriggerContract');
const { searchRecords } = require('../../../automation/formPickRecord');
const { walkAllSteps } = require('../../../automation/portability');
const { privateHeaders, loadForm, loadSession, pendingPageFor } = require('./access');
const { visitorLimiter, tokenLimiter, uploadLimiter, pickLimiter, contentLengthGuard } = require('./limits');
const { pickCaller, declaredPickField } = require('./picks');
const { friendly } = require('./friendly');
const { validate } = require('../../../core/http/validate');
const { z, bodyOf } = require('../../../core/http/schemaParts');

// The keys a pick search takes; searchPick reads each value as it always did.
const open = z.unknown().optional();
const PickBody = bodyOf({ field: open, query: open, csrf: open, sessionId: open, limit: open }, 'A search from a form');
const { bestEffort } = require('../../../utils/bestEffort');

// Per-form upload quota inside a rolling window. There is no user to bill, so
// the form itself carries the budget.
const UPLOAD_QUOTA_WINDOW_MS = 60 * 60 * 1000;
const { envInt } = require('../../../utils/envNumber.mts');
const UPLOAD_QUOTA_FILES = envInt('AUTOMATION_FORM_UPLOADS_PER_HOUR', 40, { min: 1 });
const UPLOAD_QUOTA_BYTES = envInt('AUTOMATION_FORM_UPLOAD_MIB_PER_HOUR', 200, { min: 1 }) * 1024 * 1024;

const guard = uploadGuard({ maxBytes: MAX_UPLOAD_MB * 1024 * 1024 });

// ── GET /form/:token — what to render ─────────────────

/**
 * @param {import('express').Request<{ token: string }>} req
 * @param {import('express').Response} res
 */
async function renderForm(req, res) {
    privateHeaders(res);
    const found = await loadForm(req, res);
    if (!found) return undefined;
    // Does this automation have further pages? A single-page form shows its
    // thank-you the moment the submit is accepted; a multi-page one has to
    // wait for the run, because only the server knows whether it paused for
    // another page or finished with a summary. Telling the client up front
    // keeps the common case free of a poll round-trip.
    //
    // A `form_page` can live inside a flowlet (definition.layers[key].steps),
    // reached from the trigger's top-level steps via `call_layer` — the
    // runtime dispatcher walks into layers and pauses there correctly, so a
    // scan of only the top-level steps missed those and left the visitor
    // stuck on the thank-you card while the run sat paused forever
    // (BFSF-437). walkAllSteps is the canonical "every step, every layer"
    // walker — it also visits triggers, but those carry `type: 'trigger'`
    // (with a `kind` field, e.g. 'form'), never `type: 'form_page'`, so this
    // cannot false-positive on the trigger itself.
    let multiPage = false;
    walkAllSteps(found.automation.definition || {}, (step) => {
        if (step?.type === 'form_page') multiPage = true;
    });
    return res.json({
        form: { ...renderConfig(found.definition), multiPage },
        csrf: pageToken(found),
        // The client stamps this into the submission so the server can tell
        // "filled in by a person" from "posted the instant the page loaded".
        issuedAt: Date.now(),
        // A test link (formTestPageStore.mts): the page shows a Test banner, and
        // every submission is a test run of the working copy.
        ...(found.test ? { test: true } : {}),
    });
}

// ── POST /form/:token/upload — one file ───────────────

/**
 * @param {import('express').Request<{ token: string }>} req
 * @param {import('express').Response} res
 */
async function questionPage(req, res) {
    privateHeaders(res);
    const found = await loadForm(req, res);
    if (!found) return undefined;
    // A session-scoped upload belongs to the page the run is PAUSED on, so
    // its CSRF is bound to token+session and its declared fields come from
    // that step — not from the trigger, which is a different page entirely.
    const sid = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    const loaded = sid ? await loadSession(found, sid) : null;
    const pending = (loaded && !loaded.expired) ? await pendingPageFor(loaded.session) : null;
    if (sid && !pending) {
        res.status(404).json({ error: 'Not found' });
        return undefined;
    }
    if (!matchesPage(String(req.body?.csrf || ''), found, pending)) {
        res.status(403).json({ error: 'This form expired — reload the page and try again.' });
        return undefined;
    }
    const fields = pending ? normalizeFields(pending.form) : formTriggerFields(found.definition);
    return { found, fields, sessionId: pending ? uploadScope(pending) : null };
}

/**
 * @param {import('express').Request<{ token: string }>} req
 * @param {import('express').Response} res
 */
async function uploadFile(req, res) {
    const page = await questionPage(req, res);
    if (!page) return undefined;
    return storeUpload(req, res, page.found, page.fields, page.sessionId);
}

/**
 * @param {import('express').Request} req
 * @param {Array<Record<string, any>>} fields
 */
function fileQuestion(req, fields) {
    const name = String(req.body?.field || '');
    return name ? fields.find(f => f.name === name) : fields[0];
}

/**
 * One file for a form's file question, after the caller's own gate: sized
 * against the question, under the form's quota, scanned, and recorded in the
 * upload ledger against the page (`found.token`), so only a submission through
 * that same page can claim it. Shared with the builder's form test
 * (routes/automation/formTest.js), whose files then read exactly like a
 * visitor's.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{ token: string, automation: { id: string, userId: string } }} found
 * @param {Array<Record<string, any>>} declaredFields  the page's normalised fields
 * @param {string | null} [sessionId] scope of the page the member saw
 */
async function storeUpload(req, res, found, declaredFields, sessionId = null) {
    const fileFields = declaredFields.filter(f => f.type === 'file');
    if (fileFields.length === 0) return res.status(400).json({ error: 'This form does not accept files' });

    const file = req.file; // guard guarantees a validated, in-memory buffer
    if (!file) return res.status(400).json({ error: 'No file uploaded' });
    const declared = fileQuestion(req, fileFields);
    if (!declared) return res.status(400).json({ error: 'This form has no such file question.' });
    if (file.size > declared.maxSizeMb * 1024 * 1024) {
        return res.status(413).json({ error: `That file is larger than ${declared.maxSizeMb} MB` });
    }
    if (!storageStore.isAvailable()) throw new HttpError(503, 'storage_unavailable', 'File storage is not available');

    // Per-form quota BEFORE any bytes are persisted — an anonymous visitor
    // has no account to charge, so the form carries the budget.
    const usage = await automationStore.formUploadUsage(found.token, UPLOAD_QUOTA_WINDOW_MS);
    if (usage.files >= UPLOAD_QUOTA_FILES || usage.bytes + file.size > UPLOAD_QUOTA_BYTES) {
        return res.status(429).json({ error: 'This form has received too many files recently. Please try again later.' });
    }

    const scan = await scanBuffer(file.buffer);
    if (!scan.clean) return res.status(422).json({ error: 'That file failed a malware scan' });

    // Every upload has independent retention. Reaping an abandoned copy
    // must not remove another person's attachment with identical bytes.
    const key = storageStore.buildAutomationFileKey(found.automation.userId, found.automation.id, `upload-${crypto.randomUUID()}`);
    await storageStore.uploadFile(key, file.buffer, file.mimetype, file.sanitized ? { sanitized: 'true' } : null);
    const row = await automationStore.recordFormUpload(found.token, {
        storageKey: key, field: declared.name, sessionId, visitorId: req.session?.user?.id || null,
        filename: safeFilename(file.originalname), mimeType: file.mimetype, size: file.size,
    }, { windowMs: UPLOAD_QUOTA_WINDOW_MS, files: UPLOAD_QUOTA_FILES, bytes: UPLOAD_QUOTA_BYTES }).catch(async (error) => {
        await storageStore.deleteFile(key).catch(e => bestEffort('routes/automation/formPublic/page:uploadFile', e));
        throw error;
    });
    return res.json({ fileId: row.id, filename: row.filename, size: row.size, mimeType: row.mimeType });
}

// ── POST /form/:token/pick — search one app_pick field's source ───────

/**
 * @param {import('express').Request<{ token: string }>} req
 * @param {import('express').Response} res
 */
async function searchPick(req, res) {
    const page = await questionPage(req, res);
    if (!page) return undefined;
    const field = declaredPickField(page.fields, req.body?.field);
    if (!field) return res.status(400).json({ error: 'This form has no such question' });

    const caller = await pickCaller(req);
    if (!caller) return res.status(403).json({ error: 'You have to be signed in to pick from an app.' });

    const out = await searchRecords(field.source, req.body?.query, caller, { limit: req.body?.limit });
    // A refusal is a 200 with a reason, not a 4xx: "Fireflies is not
    // connected for your account" is something the picker prints next to
    // the search box, and a status code would make the client guess.
    return res.json({ results: out.results || [], ...(out.error ? { error: out.error } : {}) });
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/**
 * @param {string | null | undefined} name
 */
function safeFilename(name) {
    const base = String(name || 'file').split(/[\\/]/).pop() || 'file';
    // Strip control chars; keep it recognisable to the person who receives it.
    return base.replace(CONTROL_CHARS, '').slice(0, 200) || 'file';
}

/**
 * GET /form/:token, POST /form/:token/upload, POST /form/:token/pick — in that order.
 * @param {import('express').Router} router
 */
function register(router) {
    router.get('/form/:token', visitorLimiter, tokenLimiter, friendly(renderForm, 'form_load_failed', 'Could not load this form'));
    router.post('/form/:token/upload', visitorLimiter, uploadLimiter, guard, friendly(uploadFile, 'upload_failed', 'Upload failed'));
    router.post('/form/:token/pick', visitorLimiter, pickLimiter, contentLengthGuard, validate({ body: PickBody }), friendly(searchPick, 'pick_failed', 'That app could not be searched'));
}

module.exports = { register, storeUpload, UPLOAD_QUOTA_WINDOW_MS, UPLOAD_QUOTA_FILES, UPLOAD_QUOTA_BYTES };
