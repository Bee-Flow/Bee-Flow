// @typecheck strict
/**
 * App Studio — the streaming AI-browse bridge.
 *
 * ONE endpoint, POST /:id/actions/:actionId/step/stream, mounted at
 * /api/studio-apps alongside the other studio routers (inherits the app_studio
 * capability gate). It runs EXACTLY ONE server step, which must resolve by
 * pre-order index to an `ai_browse` kind, and forwards the browse driver's
 * screenshot/action events to the client over SSE while it runs.
 *
 * Transport is SSE-over-POST with `data:`-only JSON frames — the exact shape
 * routes/studioAppsRun.js /ai/chat uses — plus a 15 s heartbeat (a browse can
 * wait up to 45 s for a browser slot, longer than any proxy idle timeout).
 * Client disconnect flips a cancelled flag the driver honours, which frees the
 * shared browser slot.
 *
 * Gates copy /step's order (auth → limiters → visibility → draft rule → step
 * resolved from the DEFINITION by index → role gate → per-app aiBrowsing gate,
 * the last inside browseStep). Wire contract:
 *   {type:'queued'|'start'|'frame'|'action'|'end'|'ping'|'result'|'done', …}
 *
 * ── What a caller may send ─────────────────────────────────────────────
 *
 * The body is the one useActionRunner.dispatchBrowseStep builds —
 * `{ stepIndex, formValues, vars, item?, index?, value? }` — and `?draft=1`.
 * Both are `.strict()` now, and writing them down showed three keys this route
 * never read:
 *
 *   - `item`, `index` and `value` arrived and were DROPPED. They are declared
 *     scope roots (buildServerScope), so an ai_browse step inside a loop —
 *     "for each supplier, open `item.website` and find the price" — resolved
 *     its task and URL with `item` undefined, and the owner's browser slot and
 *     model quota went on browsing nothing. The /step route passes all three;
 *     this one does now too.
 *   - `?draft=yes` (anything but '1' / 'true') silently ran the PUBLISHED
 *     definition while the owner was testing their draft.
 *   - `stepIndex: 1.5` or `"1abc"` went through parseInt and ran step 1.
 */

const { settingValue } = require('../config/serverSettings/current.mts');
const express = require('express');
const log = require('../telemetry/log');
const router = express.Router();
const { validate } = require('../core/http/validate');
const { HttpError } = require('../core/http/errors');
const { openSse } = require('../core/http/sseHelpers');
const { z, typeError } = require('../utils/zod');

const studioAppDataStore = require('../stores/studioAppDataStore');
const rlsGateway = require('../appStudio/rlsGateway');
const actionExecutor = require('../appStudio/actionExecutor');
const { stepInput, INVALID_ACTION_INPUT } = require('../shared/appDefinition/valueShape.mts');
const { resolveRequestedStep, STEP_MISMATCH, sanitizeBag, sanitizeErrorScope } = require('../appStudio/actionSequence');
const { LIMITS } = require('../appStudio/componentSpecs/limits');
const { loadVisibleApp, runsDraft, assertActionRoleAccess, visibleFormValues, wideScopeFor } = require('./studioAppRunGate');
const { resolveAudienceContext } = require('../auth/audience');
const { requireAuth } = require('../auth/permissions');
const { browseStepLimiter, aiStepLimiter } = require('../appStudio/rateLimits');
const { bestEffort } = require('../utils/bestEffort');
const { sessionUser } = require('../core/http/sessionUser');
// The run log of a browser run (package 8).
const { loggedSignedInStep } = require('../appStudio/runLog/clickRuns.mts');

// The action routes' body limit (appStudio/runBodyLimit.mts, STUDIO_APP_RUN_BODY_BYTES).
const { runBodyLimit, oversize, oversizeBody } = require('../appStudio/runBodyLimit.mts');
const { bodyLimit } = require('../appStudio/runBodyParser.mts');
const browseBody = bodyLimit(runBodyLimit);
const jsonBody = browseBody.jsonBody;
// A browse holds a browser slot up to 90 s + up to 45 s queue wait; the hard
// server cap is above that sum so a real browse finishes and only a hang is cut.
const BROWSE_HARD_MS = parseInt(String(settingValue('STUDIO_APP_BROWSE_HARD_MS')), 10)
 || 240_000;
const HEARTBEAT_MS = 15_000;

// The driver's event names → the step-stream wire types. Frame/action payloads
// are byte-identical to what agent-hub/useChatEngine already consumes.
/** @type {Record<string, string>} */
const EVENT_MAP = {
    browser_session_queued: 'queued',
    browser_session_start: 'start',
    browser_frame: 'frame',
    browser_action: 'action',
    browser_session_end: 'end',
};

/** An object that also accepts nothing at all — an absent part reads as `{}`. @template {import('zod').ZodRawShape} S @param {S} shape */
const partOf = (shape) => z.preprocess(
    (v) => (v === undefined || v === null ? {} : v),
    z.object(shape).strict(),
);

const STEP_TEXT = 'stepIndex is the position of the step in the action (0, 1, 2, …).';
const DRAFT_TEXT = 'draft is "1" or "true" to run the draft, "0" or "false" (or nothing) for the published app.';
const BAG_TEXT = (/** @type {string} */ name) => `${name} is an object of values, keyed by name.`;
const CALL_PATH_TEXT = `callPath is the list of call_action step positions, root first (at most ${LIMITS.MAX_CALL_DEPTH}).`;

const BrowseQuery = partOf({
    draft: z.enum(['1', 'true', '0', 'false'], { error: () => DRAFT_TEXT }).optional(),
});

const BrowseBody = partOf({
    // A number, or its digits as text — never parseInt's reading of "1abc".
    // Every branch carries the sentence: a union answers with the first branch
    // that reached a CHECK, so the errorMap alone would leak "Expected integer".
    stepIndex: z.union([
        z.number().int(STEP_TEXT).min(0, STEP_TEXT),
        z.string().regex(/^\d+$/, STEP_TEXT).transform(Number),
    ], { error: () => STEP_TEXT }),
    // The kind the client believes that step has (actionSequence.resolveRequestedStep checks it).
    kind: z.string({ error: 'kind is the kind of the step at stepIndex.' }).min(1, 'kind is the kind of the step at stepIndex.').max(40, 'kind is the kind of the step at stepIndex.').optional(),
    // Their contents are sanitizeBag's to bound; the schema only asks for a map.
    formValues: z.record(z.string(), z.unknown(), { error: typeError({ invalid: BAG_TEXT('formValues') }) }).nullish(),
    vars: z.record(z.string(), z.unknown(), { error: typeError({ invalid: BAG_TEXT('vars') }) }).nullish(),
    // The loop's row, its position and the trigger's value: client-supplied
    // scope roots, bounded by the action body limit like everything else here.
    item: z.unknown().optional(),
    index: z.number({ error: typeError({ invalid: 'index is the loop position (0, 1, 2, …).' }) })
        .int('index is the loop position (0, 1, 2, …).').min(0, 'index is the loop position (0, 1, 2, …).').optional(),
    value: z.unknown().optional(),
    // A step inside a called action: the call_action ordinals, root first (the
    // URL keeps the root action), and the params the called action reads.
    callPath: z.array(z.number().int(CALL_PATH_TEXT).min(0, CALL_PATH_TEXT), { error: () => CALL_PATH_TEXT })
        .max(LIMITS.MAX_CALL_DEPTH, CALL_PATH_TEXT).optional(),
    params: z.record(z.string(), z.unknown(), { error: typeError({ invalid: BAG_TEXT('params') }) }).nullish(),
    // Inside an onError handler: the failure it handles (scope root `error`).
    error: require('./studio/appRuntimeSchemas').ErrorScope.optional(),
    // The run log's key of this click (appStudio/runLog/clickRuns.mts).
    runKey: z.string({ error: 'runKey is the run key the app made for this click.' }).regex(/^rk_[A-Za-z0-9_-]{16,64}$/, 'runKey is the run key the app made for this click.').optional(),
    // Read only for an app with serverScope: 'wide' (appStudio/actionExecutor/wideScope.mts), as on /step.
    screenParams: z.record(z.string(), z.unknown(), { error: typeError({ invalid: BAG_TEXT('screenParams') }) }).nullish(),
    forms: z.record(z.string(), z.unknown(), { error: typeError({ invalid: BAG_TEXT('forms') }) }).nullish(),
    actionResults: z.record(z.string(), z.unknown(), { error: typeError({ invalid: BAG_TEXT('actionResults') }) }).nullish(),
});

router.post('/:id/actions/:actionId/step/stream', requireAuth, jsonBody, validate({ query: BrowseQuery, body: BrowseBody }), async (/** @type {import('express').Request<{ id: string, actionId: string }>} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => {
    // Body limit (the same guard as the other action routes) before anything else.
    const tooLarge = oversize(req.body, runBodyLimit());
    if (tooLarge) return res.status(413).json(oversizeBody(tooLarge));

    // Rate limits: the tight browse bucket + the shared AI-step bucket (a browse
    // is a model-driven agent loop).
    if (!(await browseStepLimiter.check(req, res))) return;
    if (!(await aiStepLimiter.check(req, res))) return;

    try {
        const userId = sessionUser(req).id;
        const actionId = req.params.actionId;
        const app = await loadVisibleApp(req, res);
        if (!app) return;

        const isOwner = app.userId === userId;
        const wantDraft = runsDraft(req, res, app);
        const def = wantDraft ? app.definition : app.publishedDefinition;

        // Inside a called action when the body carries a callPath; the role gate stays on the root.
        const resolved = resolveRequestedStep(def, actionId, req.body.stepIndex, req.body.callPath, req.body.kind);
        if ('error' in resolved && resolved.error === 'mismatch') return res.status(409).json(STEP_MISMATCH);
        if ('error' in resolved) return res.status(404).json({ error: resolved.error === 'action' ? 'Action not found' : 'Step not found' });
        const { step, ownerActionId } = resolved;
        // This endpoint runs ONLY ai_browse. Anything else belongs on /step.
        if (step.kind !== 'ai_browse') return res.status(400).json({ error: 'This endpoint only runs ai_browse steps' });

        // Role gate BEFORE opening the stream — a 403 is JSON, not an SSE frame.
        const { userGroups } = await resolveAudienceContext(req);
        const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
        const dataModel = (meta && meta.model) ? meta.model : null;
        const role = await rlsGateway.resolveViewerRole(app, userId, dataModel, { userGroups });
        if (!assertActionRoleAccess(res, def, actionId, role, { isOwner })) return;
        const input = stepInput(def, actionId, ownerActionId, req.body);
        if (!input.ok) return res.status(422).json(INVALID_ACTION_INPUT);
        // A role-less viewer must not spend the owner's browser slot / model quota.
        if (!isOwner && !role) return res.status(403).json({ error: 'You do not have access to this app yet' });

        // ── Open the SSE stream ──────────────────────────────────────────
        const { sendRaw } = openSse(res, { headers: { 'Cache-Control': 'no-cache, no-transform' }, flush: true, viaSetHeader: true });
        const send = (/** @type {Record<string, unknown>} */ obj) => sendRaw(`data: ${JSON.stringify(obj)}\n\n`);
        const bridge = (/** @type {string} */ event, /** @type {Record<string, unknown>} */ data) => {
            const type = EVENT_MAP[event];
            if (type) send({ type, ...data });
        };

        let cancelled = false;
        // On the RESPONSE: a POST's request stream closes as soon as its body
        // is read, long ahead of this handler, so req 'close' never fires
        // here and a closed tab would keep the browser session running.
        const onClose = () => { if (!res.writableEnded) cancelled = true; };
        res.on('close', onClose);
        const hardTimer = setTimeout(() => { cancelled = true; }, BROWSE_HARD_MS);
        const heartbeat = setInterval(() => send({ type: 'ping' }), HEARTBEAT_MS);

        try {
            const formValues = visibleFormValues(def, actionId, role, sanitizeBag(req.body.formValues));
            const vars = sanitizeBag(req.body.vars);
            const result = /** @type {{ ok: boolean, result?: unknown, error?: string, code?: string, limit?: number, used?: number }} */ (await loggedSignedInStep({ app, actionId, userId, draft: wantDraft, def, step, body: req.body, ownerActionId }, () => actionExecutor.executeDataStep(app, dataModel, step, {
                viewerId: userId,
                viewerName: sessionUser(req).name || null,
                viewerEmail: sessionUser(req).email || null,
                role,
                orgId: app.organizationId || null,
                actionId: ownerActionId,
                def,                                   // browseStep needs aiBrowsing
                aiWebSearch: require('../appStudio/aiWebSearch.mts').webSearchOn(def), // ai_generate / ai_extract web search (aiWebSearch.mts)
                formValues,
                vars,
                variables: Array.isArray(def && def.variables) ? def.variables : null,
                // The loop's scope roots, exactly as /step passes them — a
                // browse task or URL that reads `item.website` inside a loop
                // resolved against undefined before these were forwarded.
                item: req.body.item,
                index: req.body.index,
                value: input.value,
                params: sanitizeBag(req.body.params),
                ...wideScopeFor(def, role, req.body), // serverScope: 'wide' only; forms without the fields this role does not see
                error: sanitizeErrorScope(req.body.error),
                browse: { send: bridge, isCancelled: () => cancelled },
            })));
            send({ type: 'result', ok: !!result?.ok, result: result?.result || null, error: result?.error || null, code: result?.code || null });
            send({ type: 'done' });
        } catch (e) {
            log.error(`[StudioAppBrowse] ${e.message}`);
            send({ type: 'result', ok: false, error: 'The browse step failed' });
            send({ type: 'done' });
        } finally {
            clearInterval(heartbeat);
            clearTimeout(hardTimer);
            res.off('close', onClose);
            res.end();
        }
    } catch (err) {
        if (!res.headersSent) return next(err);
        log.error(`[StudioAppBrowse] ${err.message}`);
        try { res.write(`data: ${JSON.stringify({ type: 'result', ok: false, error: 'Browse failed' })}\n\n`); } catch (err) { bestEffort('routes/studioAppBrowse:anon', err); /* gone */ }
        res.end();
    }
});

// Body-parser failures → JSON (mirrors studioAppsRun).
router.use((/** @type {Error & { type?: string, status?: number, statusCode?: number }} */ err, /** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => {
    // A schema refusal already names its field in words; the terminal handler
    // answers it with those details instead of this generic sentence.
    if (err instanceof HttpError) return next(err);
    if (err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413) {
        return res.status(413).json(browseBody.parserRefusal(/** @type {{ length?: unknown, limit?: unknown }} */ (/** @type {unknown} */ (err))));
    }
    log.error(`[StudioAppBrowse] body parse error: ${err?.message}`);
    return res.status(400).json({ error: 'Invalid request body' });
});

module.exports = router;
