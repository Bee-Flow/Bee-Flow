// §WS5 #4 — webhook management + run details/retry/approve/cancel/agent-invoke,
// extracted verbatim from routes/automation.js.
const express = require('express');
const { assertCurrentDraft, draftRevision } = require('../../shared/automation/draftRevision');
const { liveHasTrigger } = require('../../core/automationRunner/definitionForRun');
const { runDry } = require('./runDry');
const { RetryBody, retrySelection } = require('./retryVersions');
const { assertStartAccess } = require('../../usecases/automation/runStart.mts');
const router = express.Router();
const automationStore = require('../../stores/automationStore');
const { webhookUrlForSlug, formUrlForToken } = require('../../automation/publicUrl');
const { perUserRateLimit } = require('../../utils/perUserRateLimit');
const { validate } = require('../../core/http/validate');
const { bodyOf } = require('../../core/http/schemaParts');
const { HttpError } = require('../../core/http/errors');
// Handoff 5 sharing: what a role may do with an automation and its runs.
const { makeAutomationAccess, mayReadRun, mayActOnRun, mayStartRun, runControls, roleSatisfies } = require('../../automation/access');
const { isDurableWait } = require('../../core/automationModel/durableWait.mts');
const { callbackHash, callbackUrl, mintCallbackToken } = require('../../core/automationRunner/durableWait.mts');
const { resolvePublicBaseUrl } = require('../../utils/publicUrl');
const { replayFacts } = require('../../core/automationModel/runProfile.mts');
const { assertCanReadRunData, redactRunForViewer, redactStepsForViewer, redactChainStepsForViewer } = require('../../auth/callerRunVisibility');
const { envInt } = require('../../utils/envNumber.mts');
const automationAccess = makeAutomationAccess({ store: automationStore });
// @typecheck
// The caller's access to the automation behind a RUN, or null after a 403
// (see runGuard in automation/access.js for the 'read' / 'act' / 'edit' rules).
/**
 * @param {string} need
 */
const runAccess = (req, /** @type {import('express').Response} */ res, run, need) => automationAccess.runGuard(req, res, run, need);

// Per-user throttle for the run-spawning endpoints (retry re-executes a run;
// agent-invoke runs an agent-callable automation). Same budget as the other
// run-trigger endpoints (routes/automation/runs.js). Keyed by session user id.
const RUN_TRIGGER_RPM = envInt('AUTOMATION_RUN_TRIGGER_RPM', 30, { min: 1 });
const runTriggerLimiter = perUserRateLimit({ windowMs: 60_000, max: RUN_TRIGGER_RPM });

const {
    TriggerStepBody, WebhookCreateBody, WebhookTestBody, ApproveStepBody, ApproveRunBody, CancelRunBody, FormPickBody, AgentInvokeBody, FullOutputQuery, RunFormBody,
} = require('./runOpsSchemas');
const { fallback } = require('../../utils/bestEffort');
const { startCapped, pendingRunBody } = require('../../core/automationRunner/startCapped.mts');
const { pendingFormPage, formJourneyExtras, refusePublicJourney, finaliseContinuedRun, closeFormWait, addRunViewFacts } = require('../../usecases/automation/runPauseOps.mts');


router.post('/:id/webhook', validate({ body: WebhookCreateBody }), async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'edit')) return;

    assertCurrentDraft(a, req.body.expectedRevision);
    // Optional triggerStepId (scoped multi-trigger slice): which trigger
    // node this webhook URL fires. Omitted → the primary trigger (today's
    // sole behavior). When provided, it must name an ACTUAL webhook-kind
    // trigger on this automation — otherwise a typo'd/removed id would
    // silently fire the wrong branch of the graph forever.
    let triggerStepId = null;
    if (req.body.triggerStepId) {
        const candidates = [a.definition?.trigger, ...(Array.isArray(a.definition?.triggers) ? a.definition.triggers : [])];
        const match = candidates.find(t => t?.id === req.body.triggerStepId);
        if (!match) return res.status(400).json({ error: 'triggerStepId does not match any trigger on this automation' });
        if (match.kind !== 'webhook') return res.status(400).json({ error: `Trigger "${req.body.triggerStepId}" is not a webhook trigger` });
        triggerStepId = match.id;
    }

    // Signed (the default) or a header token for callers that cannot sign; the secret (or token) is in this answer once.
    const wh = await automationStore.createWebhook(a.id, triggerStepId, { authMode: req.body.authMode || 'hmac' });
    // Absolute, not a relative path: the client shows
    // this URL for the user to paste into an external system, so a
    // path-only value is unusable.
    res.set('Cache-Control', 'private, no-store');
    res.json({ webhook: { ...wh, url: webhookUrlForSlug(wh.id, req) }, url: webhookUrlForSlug(wh.id, req) });
});

router.get('/:id/webhooks', async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'edit')) return;
    const list = await automationStore.getWebhooksForAutomation(a.id, draftRevision(a));
    // The absolute URL on every row (the panel never rebuilds the origin), and its
    // newest deliveries: what became of each, a size and a short hash, never a body.
    const log = await automationStore.recentWebhookDeliveries(list.map(w => w.id), 20);
    res.set('Cache-Control', 'private, no-store');
    const webhooks = list.map(w => {
        const published = !w.triggerStepId || liveHasTrigger(a, w.triggerStepId, 'webhook');
        const state = a.isDraft || !published ? 'unpublished' : a.isActive ? 'active' : 'paused';
        return {
            ...w, state, url: webhookUrlForSlug(w.id, req),
            ...(w.testAddress ? { testAddress: { ...w.testAddress, url: webhookUrlForSlug(w.testAddress.id, req) } } : {}),
            deliveries: (log[w.id] || []).map(d => ({ ...d, bodyHash: d.bodyHash ? d.bodyHash.slice(0, 12) : null })),
        };
    });
    res.json({ webhooks });
});

/**
 * Rotate a webhook's secret (its HMAC secret, or its header token). The slug (URL) stays the same; the secret
 * from before keeps verifying until `previousValidUntil` (the operator's
 * overlap; null = it stopped at once). The new secret is returned ONCE so the
 * user can copy it before navigating away: it is stored sealed.
 */
router.post('/:id/webhook/:slug/rotate', validate({ body: bodyOf({}, 'Rotating a webhook address') }), async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'edit')) return;
    const rotated = await automationStore.rotateWebhookSecret(req.params.slug, a.id);
    if (!rotated) return res.status(404).json({ error: 'Webhook not found' });
    res.set('Cache-Control', 'private, no-store');
    res.json({ webhook: rotated });
});

router.delete('/:id/webhook/:slug', async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'edit')) return;
    const ok = await automationStore.deleteWebhook(req.params.slug, a.id);
    if (!ok) return res.status(404).json({ error: 'Webhook not found' });
    res.json({ success: true });
});

// ── Form pages (`kind: 'form'`) ───────────────────────
//
// Same owner-only shape as the webhook endpoints above. The one real
// difference: the form's token IS its URL and its credential in one, so there
// is no secret to rotate — rotating means minting a new row, and the old link
// stops working immediately.

/** Which trigger node on this automation a form URL may be issued for. */
async function resolveFormTrigger(a, requestedId) {
    const candidates = [a.definition?.trigger, ...(Array.isArray(a.definition?.triggers) ? a.definition.triggers : [])];
    if (requestedId === undefined || requestedId === null) {
        const primary = a.definition?.trigger;
        return primary?.kind === 'form' ? { ok: true, id: null } : { ok: false, error: 'This automation does not start with a form trigger' };
    }
    const match = candidates.find(t => t?.id === requestedId);
    if (!match) return { ok: false, error: 'triggerStepId does not match any trigger on this automation' };
    if (match.kind !== 'form') return { ok: false, error: `Trigger "${requestedId}" is not a form trigger` };
    return { ok: true, id: match.id };
}

router.post('/:id/form', validate({ body: TriggerStepBody }), async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'edit')) return;

    const resolved = await resolveFormTrigger(a, req.body.triggerStepId);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });

    // One live URL per trigger node. Asking twice returns the existing one
    // rather than silently orphaning the link the author already published.
    const existing = (await automationStore.getFormPagesForAutomation(a.id))
        .find(p => (p.triggerStepId || null) === resolved.id);
    const page = existing || await automationStore.createFormPage(a.id, resolved.id);
    return res.json({ form: { ...page, url: formUrlForToken(page.id, req) }, url: formUrlForToken(page.id, req) });
});

router.get('/:id/forms', async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'view')) return;
    const list = await automationStore.getFormPagesForAutomation(a.id);
    return res.json({ forms: list.map(p => ({ ...p, url: formUrlForToken(p.id, req) })) });
});

router.post('/:id/form/:token/rotate', validate({ body: bodyOf({}, 'Rotating a form address') }), async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'edit')) return;
    const rotated = await automationStore.rotateFormPage(req.params.token, a.id);
    if (!rotated) return res.status(404).json({ error: 'Form not found' });
    return res.json({ form: { ...rotated, url: formUrlForToken(rotated.id, req) }, url: formUrlForToken(rotated.id, req) });
});

router.delete('/:id/form/:token', async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, a, 'edit')) return;
    const ok = await automationStore.deleteFormPage(req.params.token, a.id);
    if (!ok) return res.status(404).json({ error: 'Form not found' });
    return res.json({ success: true });
});

router.get('/runs/:id', async (req, res) => {
    const run = await automationStore.getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Not found' });
    const access = await runAccess(req, res, run, 'read');
    if (!access) return;
    // Opened from the history, this row stands for the whole journey — so
    // it reports the outcome of the leg that ran LAST, not the 'success'
    // this leg recorded when it handed off to the one that continued it.
    const leg = await automationStore.getLatestRunInChain(run.id);
    if (leg && leg.id !== run.id && leg.userId === run.userId && leg.automationId === run.automationId) {
        Object.assign(run, {
            journeyRunId: leg.id,
            status: leg.status,
            cancelRequested: leg.cancelRequested === true,
            finishedAt: leg.finishedAt,
            summary: leg.summary,
            error: leg.error,
            errorClass: leg.errorClass,
            handledErrorCount: leg.handledErrorCount,
            awaitingStepId: leg.awaitingStepId,
            // Carried for the same reason as awaitingStepId: now that an
            // author can SET a deadline, a journey that paused, continued
            // and paused again would otherwise show the countdown chip
            // empty — a run with a live deadline claiming it has none.
            awaitingStepExpiresAt: leg.awaitingStepExpiresAt,
            // Handoff 5: the sentence is the last leg's too.
            outcome: leg.outcome ?? null,
            durationMs: (leg.finishedAt && run.startedAt)
                ? Math.max(0, new Date(leg.finishedAt).getTime() - new Date(run.startedAt).getTime())
                : null,
        });
    }
    await addRunViewFacts(req.session, run);
    const viewerId = req.session.user.id;
    const canStart = access.via === 'owner'
        ? (await automationAccess.canStartById(run.automationId, viewerId, req.session)) === true
        : mayStartRun(access);
    res.json({ run: { ...redactRunForViewer(run, viewerId), ...runControls(run, access, viewerId), canStart } });
});

router.get('/runs/:id/steps', async (req, res) => {
    const run = await automationStore.getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Not found' });
    const access = await runAccess(req, res, run, 'read');
    if (!access) return;
    // The WHOLE journey, not just this leg. An automation that paused on a form
    // continues in a child run, and each leg only records the steps it
    // dispatched live — so reading one leg shows a timeline full of holes
    // where the earlier pages ran. The history lists a journey as one row;
    // opening it has to show one run's worth of steps.
    const steps = await automationStore.getRunStepsForChain(run.id);
    const legs = await automationStore.getRunsInChain(run.id).catch((e) => fallback('routes/automation/webhooksAndRunOps:anon#3', e, []));   // unknown legs are hidden (callerRunVisibility)
    // Return the flow snapshot AS IT WAS at run time so run history renders
    // the steps that actually existed then, not the current definition.
    // A legacy run may predate snapshots. The working copy is a valid
    // fallback only while it is still that very version.
    const maySeeFlow = roleSatisfies(access.role, 'view');
    let definition = maySeeFlow ? await automationStore.getVersionDefinition(run.automationId, run.version) : null;
    if (maySeeFlow && !definition) {
        const a = await automationStore.getAutomation(run.automationId);
        definition = a && run.version != null && a.version === run.version ? a.definition : null;
    }
    res.json({ steps: redactChainStepsForViewer(run, legs, steps, req.session.user.id), definition, version: run.version });
});

/**
 * The full output of one step whose run-history row holds only the truncation
 * sentinel. The row keeps 256 KB at most; above that the store
 * keeps a full copy beside it and the sentinel says so in `fullOutputRef`,
 * which is where the Output panel gets these three coordinates. `:id` is the
 * LEG that recorded the row (the ref's runId), not necessarily the journey's
 * root. Same owner check as the steps above; the copy is the already-redacted
 * value, exactly what the row would have held without the cap.
 */
router.get('/runs/:id/steps/:stepId/full-output', validate({ query: FullOutputQuery }), async (/** @type {import('express').Request<{ id: string, stepId: string }, any, any, { attempts?: number }>} */ req, res) => {
    const run = await automationStore.getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Not found' });
    if (!await runAccess(req, res, run, 'read')) return;
    assertCanReadRunData(run, req.session.user.id);
    const output = await automationStore.getRunFullOutput(run.id, req.params.stepId, req.query.attempts);
    if (output == null) return res.status(404).json({ error: 'No full copy of this output was kept' });
    res.json({ output });
});

/**
 * "Run again with this input". Re-fires `executeAutomation` with the original
 * triggerKind, payload and entry trigger, and links the new run to the old via
 * `parent_run_id` so the history shows the lineage. Manual user action;
 * synchronous wait capped at 60s to mirror /run.
 *
 * A finished whole run may be run again (success, error, cancelled),
 * not only a failed one. A journey that is still running or waiting on a
 * person is refused with 409 run_not_finished: its input is still in use.
 * Both answers carry `runId`, the new run's id (the 202 too, once the run row
 * exists).
 */
const RETRYABLE_STATUSES = new Set(['success', 'error', 'cancelled']);
router.post('/:id/runs/:runId/retry', runTriggerLimiter, validate({ body: RetryBody }), async (req, res) => {
    const userId = req.session.user.id;
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    const access = await automationAccess.guard(req, res, a, 'start');
    if (!access) return;
    const original = await automationStore.getRun(req.params.runId);
    if (!original) return res.status(404).json({ error: 'Run not found' });
    if (original.automationId !== a.id) return res.status(400).json({ error: 'Run does not belong to this automation' });
    // Only a run this caller may read may be run again: a run-only caller
    // retries the runs they started, nobody else's input.
    if (original.userId !== userId && !mayReadRun(original, access, userId)) {
        return res.status(403).json({ error: 'Forbidden', code: 'automation_forbidden', need: 'view' });
    }
    // A retry replays the original's trigger payload and recorded steps.
    assertCanReadRunData(original, userId, 'run it again');
    // Running a TEST run again tests the working copy: that needs `edit`.
    const replay = replayFacts(original);
    if (replay.isTest && !roleSatisfies(access.role, 'edit')) {
        return res.status(403).json({ error: 'Forbidden', code: 'automation_forbidden', need: 'edit' });
    }
    if (replay.partial || replay.harness) {
        throw new HttpError(409, 'run_requires_context', 'Repeat this step or scenario from the editor to keep its original scope.');
    }
    await assertStartAccess(a, access, replay.isTest, userId);
    await assertJourneyFinished(original);
    const selected = await retrySelection(req, res, { a, original, userId, access });
    if (!selected) return;

    const runner = require('../../core/automationRunner');
    const result = await startCapped(onRunCreated => runner.executeAutomation(selected.automation, {
        triggerKind: original.triggerKind || 'manual',
        triggerPayload: original.triggerPayload ?? null,
        mode: replay.simulated ? 'dry_run' : 'live',
        pausesRequested: replay.pausesRequested,
        parentRunId: original.id,
        rootStepId: selected.rootStepId,
        isTest: replay.isTest,
        startedByUserId: userId,
        onRunCreated,
    }), { respond: req.body?.respond, label: 'automation/retry' });
    if (result.kind === 'pending') return res.status(202).json(pendingRunBody(result.runId));
    const { run } = result;
    const steps = await automationStore.getRunSteps(run.id).catch((e) => fallback('routes/automation/webhooksAndRunOps:retry', e, []));
    return res.status(200).json({ accepted: true, runId: run.id, run, steps });
});

// A form journey's head records success as soon as it hands off to a
// waiting leg. Only the last leg tells us whether the input is still in use.
async function assertJourneyFinished(original) {
    const leg = await automationStore.getLatestRunInChain(original.id);
    const status = (leg || original).status;
    if (!RETRYABLE_STATUSES.has(status)) {
        throw new HttpError(409, 'run_not_finished', 'This run has not finished yet, so it cannot be run again.', { status: status || null });
    }
}

/** The current leg of the journey. A failed read must never target an earlier leg. */
async function resolveActionableRun(runId) {
    const addressed = await automationStore.getRun(runId);
    if (!addressed) return null;
    const leg = await automationStore.getLatestRunInChain(runId);
    if (!leg) return addressed;
    return leg.userId === addressed.userId && leg.automationId === addressed.automationId ? leg : null;
}

router.post('/runs/:runId/approve-step', validate({ body: ApproveStepBody }), async (req, res) => {
    const userId = req.session.user.id;
    // Address the JOURNEY, not the row. The history collapses a run and
    // everything that continued it into one line, so the id arriving here
    // is often the head — which finished the moment it handed off, and
    // would 409 as 'success, not awaiting_approval' while the leg that is
    // genuinely waiting sits one link further down.
    const original = await resolveActionableRun(req.params.runId);
    if (!original) return res.status(404).json({ error: 'Run not found' });
    // A run role gives visibility. Only the current approver may decide.
    if (!await runAccess(req, res, original, 'read')) return;
    if (original.status !== 'awaiting_approval') {
        return res.status(409).json({ error: `Run is in ${original.status} state, not awaiting_approval` });
    }
    if (!original.awaitingStepId) {
        return res.status(409).json({ error: 'Run has no recorded awaiting step' });
    }

    const { decision, reason, answers, respond } = req.body;
    const approvalService = require('../../automation/approvalService');
    const viewer = await require('../../automation/pausedRunFacts.mts').approvalViewerFor(req.session);
    const approval = await approvalService.ensureApprovalForRun(original);
    if (!approval || (req.body.expectedStepId !== undefined && req.body.expectedStepId !== original.awaitingStepId)
        || (req.body.expectedApprovalId !== undefined && req.body.expectedApprovalId !== approval.id)
        || (req.body.expectedStage !== undefined && req.body.expectedStage !== (approval.stage ?? null))) {
        return res.status(409).json({ code: 'approval_changed', error: 'The request changed. Review the current approval.' });
    }
    if (!approvalService.canDecide(approval, viewer)) {
        return res.status(403).json({ error: 'You cannot decide this approval.' });
    }

    const { code, body } = await approvalService.decide({
        approval,
        run: original,
        deciderId: userId,
        decision,
        reason,
        answers,
        source: 'builder',
        respond,
    });
    return res.status(code).json(body);
});

// ── Testing a form journey from the builder ───────────────────────────────
//
// A form-triggered automation is the one kind you cannot test by pressing Run:
// the trigger IS a page somebody fills in. Its public page is no help while you
// are building — formPublic 404s a draft or deactivated automation on purpose — so
// the builder shows the form itself, in an overlay, and runs the automation with
// what you typed.
//
// These two endpoints are the rest of that journey. An automation can pause again
// at a `form_page` step, and until now a run started from the builder simply
// stopped there with nothing on screen to continue it: the only surface that
// could answer page two was the public page the author cannot reach yet.
//
// Owner-only, like every other run operation here. They are NOT a second public
// form surface: there is no token, no session, no CSRF and no anonymous path —
// the caller is a signed-in owner acting on their own run.

/**
 * Is this run's automation paused on a form page, and if so, which one?
 *
 * The builder's overlay polls this while a test run is in flight. It addresses
 * the JOURNEY (resolveActionableRun), because a run that already handed off to
 * a child finished the moment it did so, and the leg that is genuinely waiting
 * is one link further down.
 */
router.get('/runs/:runId/form', async (req, res) => {
    const run = await resolveActionableRun(req.params.runId);
    if (!run) return res.status(404).json({ error: 'Not found' });
    const access = await runAccess(req, res, run, 'read');
    if (!access) return;
    assertCanReadRunData(run, req.session.user.id, 'see or answer its form');
    const pending = await pendingFormPage(run);
    return res.json({
        runId: run.id,
        status: run.status,
        ...(pending ? { waiting: true, stepId: pending.stepId, form: pending.form } : { waiting: false }),
        canAct: mayActOnRun(run, access, req.session.user.id),
        ...await formJourneyExtras(req.session, run),
    });
});

/**
 * Answer the form page a run is paused on, and continue it.
 *
 * Body: { stepId, values }. `stepId` is checked against the run rather than
 * trusted: it says WHICH page the answers are for, and a stale overlay posting
 * page two's answers at page three would otherwise coerce them against the
 * wrong declaration.
 *
 * Returns the CHILD run, linked to the parent — the same lineage the approval
 * resume produces.
 */
router.post('/runs/:runId/form', runTriggerLimiter, validate({ body: RunFormBody }), async (req, res) => {
    const userId = req.session.user.id;
    const run = await resolveActionableRun(req.params.runId);
    if (!run) return res.status(404).json({ error: 'Not found' });
    if (!await runAccess(req, res, run, 'act')) return;
    assertCanReadRunData(run, userId, 'see or answer its form');
    if (run.status !== 'awaiting_form') {
        return res.status(409).json({ error: `Run is in ${run.status} state, not awaiting_form` });
    }
    const pending = await pendingFormPage(run);
    if (!pending) return res.status(409).json({ error: 'Run has no form page to answer' });
    await refusePublicJourney(run);
    const wanted = req.body.stepId || '';
    if (wanted && wanted !== pending.stepId) {
        return res.status(409).json({ error: 'That page has already been answered — reload the run.' });
    }

    const { normalizeFields, coerceSubmission } = require('../../automation/formTriggerContract');
    const fields = normalizeFields(pending.form);
    const { values, picks, errors } = coerceSubmission(fields, req.body.values);
    if (errors.length) return res.status(400).json({ error: 'Some answers need attention', fields: errors });

    // Records picked from an app, read as the person testing — the same
    // rule the public page follows, and the reason this cannot be a
    // fire-and-forget resume with the raw body.
    if (picks.length) {
        const { describePick } = require('../../automation/formPickRecord');
        const caller = await formPickCaller(req);
        for (const { field, index, multiple, withText, pick } of picks) {
            const described = await describePick(pick, { withText, caller });
            if (multiple) { if (Array.isArray(values[field])) values[field][index] = described; }
            else values[field] = described;
        }
    }

    const runner = require('../../core/automationRunner');
    // The parent is closed the moment the child exists, not when it ends: an
    // answer that continues past the response cap must not leave it waiting.
    let finalised = false;
    const finalise = async (/** @type {{ id?: string } | null | undefined} */ child) => {
        if (finalised || !child?.id) return;
        finalised = true;
        finaliseContinuedRun(run, /** @type {{ id: string }} */ (child));
    };
    const outcome = await startCapped((onRunCreated) => runner.resumeFromStep(run.id, pending.stepId, {
        decision: { ...values }, userId, claimFormPage: true,
        onRunCreated: async (child) => { onRunCreated(child); await finalise(child); },
    }), { respond: req.body.respond, label: 'automation/runs/form' });
    if (outcome.kind === 'pending') return res.status(202).json(pendingRunBody(outcome.runId));
    const child = outcome.run;
    await finalise(child);
    const steps = child?.id ? await automationStore.getRunSteps(child.id).catch((e) => fallback('routes/automation/webhooksAndRunOps:anon#7', e, [])) : [];
    return res.json({ accepted: true, run: redactRunForViewer(child, userId), steps: redactStepsForViewer(child, steps, userId) });
});

/**
 * The picker behind an `app_pick` question, while the automation is being BUILT.
 *
 * The public page's picker (formPublic's /form/:token/pick) is unreachable
 * here: it needs a token, and 404s a draft automation on purpose. So the builder
 * gets its own, and the two differ in exactly one way — this one takes the
 * SOURCE directly instead of resolving it from a declared field.
 *
 * That is deliberate, not a shortcut. On the public page the caller is a
 * visitor, so which app may be searched has to come from the author's
 * declaration and never from the request. Here the caller IS the author, acting
 * on their own account, searching a closed list of read-only sources they could
 * already reach from chat. Insisting on a declared field would only mean the
 * picker stopped working for the question they are in the middle of adding —
 * the form is not saved yet.
 */
router.post('/:id/form-pick', runTriggerLimiter, validate({ body: FormPickBody }), async (req, res) => {
    const a = await automationStore.getAutomation(req.params.id);
    if (!a) return res.status(404).json({ error: 'Not found' });
    // Searches as the CALLER (their own connected account), so starting it
    // is enough: the picker is part of testing the form.
    if (!await automationAccess.guard(req, res, a, 'run')) return;

    const { searchRecords } = require('../../automation/formPickRecord');
    const caller = await formPickCaller(req);
    if (!caller) return res.status(403).json({ error: 'Forbidden' });
    const out = await searchRecords(/** @type {string} */ (req.body.source), /** @type {string} */ (req.body.query), caller, { limit: /** @type {number} */ (req.body.limit) });
    // A refusal is a 200 with a reason — "Fireflies is not connected for
    // your account" is something the picker prints beside its search box.
    return res.json({ results: out.results || [], ...(out.error ? { error: out.error } : {}) });
});

/** Who the picker searches as: the signed-in owner testing their own automation. */
async function formPickCaller(req) {
    const user = req.session?.user;
    if (!user?.id) return null;
    let access = { orgIds: [], userGroupIds: [], isSuperAdmin: false };
    try { access = await require('../transcriptions/shared').resolveAccessContext(req); } catch (err) { fallback('routes/automation/webhooksAndRunOps:formPickCaller', err); /* narrower, never wider */ }
    return {
        userId: user.id,
        session: req.session,
        isAdmin: !!req.session?.isAdmin,
        orgId: user.organizationId || null,
        orgIds: access.orgIds,
        userGroupIds: access.userGroupIds,
        isSuperAdmin: access.isSuperAdmin,
    };
}

// Rotate only the exact waiting leg the editor opened. A stale page may
// never supersede a later wait elsewhere in the journey.
router.post('/runs/:runId/callback-token', runTriggerLimiter, validate({ body: bodyOf({}, 'Replacing a callback token') }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const run = await automationStore.getRun(req.params.runId);
    if (!run) return res.status(404).json({ error: 'Not found' });
    if (!await runAccess(req, res, run, 'edit')) return;
    assertCanReadRunData(run, req.session.user.id);
    const token = mintCallbackToken();
    if (run.status !== 'awaiting_callback' || !run.awaitingStepId || !await automationStore.replaceCallbackToken(run.id, run.awaitingStepId, callbackHash(token))) {
        return res.status(409).json({ error: 'This run is no longer waiting for a callback.' });
    }
    return res.json({ url: callbackUrl(run.id, resolvePublicBaseUrl(req)), token, expiresAt: run.awaitingStepExpiresAt });
});

function matchesCancelTarget(run, body) {
    if (body?.expectedLegId && body.expectedLegId !== run.id) return false;
    if (!body?.expectedStepId) return true;
    return (run.status === 'awaiting_approval' || run.status === 'awaiting_form' || isDurableWait(run.status)) && body.expectedStepId === run.awaitingStepId;
}

/**
 * Request cancellation of an in-flight run. Honoured at the next "between
 * steps" check on whichever runner pod is executing the run, so cancel
 * latency is bounded by step duration. Acknowledges immediately; the UI
 * polls run status to confirm the cancellation took effect.
 */
router.post('/runs/:runId/cancel', validate({ body: CancelRunBody }), async (req, res) => {
    const userId = req.session.user.id;
    // Same as approve-step: stop the leg that is actually running, not the
    // journey head that finished when it handed off.
    const original = await resolveActionableRun(req.params.runId);
    if (!original) return res.status(404).json({ error: 'Not found' });
    if (!await runAccess(req, res, original, 'act')) return;
    // A restart of yesterday's paused test must not cancel a continuation
    // that another tab or approver started in the meantime.
    if (!matchesCancelTarget(original, req.body)) return res.status(409).json({ error: 'The run has moved on. Refresh its status.' });
    if (isDurableWait(original.status)) {
        const closed = await automationStore.closeDurableWait(original.id, original.awaitingStepId, original.status);
        if (!closed) return res.status(409).json({ error: 'The waiting run changed.' });
        require('../../core/runEventBus').emitRunClosed(closed, { status: 'cancelled', summary: closed.summary });
        return res.status(202).json({ accepted: true, run: redactRunForViewer(closed, userId) });
    }
    if (!['queued', 'running', 'awaiting_approval', 'awaiting_form'].includes(original.status)) {
        return res.status(409).json({ error: `Run is in ${original.status} state and cannot be cancelled` });
    }
    // A run paused on a form page has nothing executing either: closing it
    // is the cancel (pauses F6, run-watch F9).
    if (original.status === 'awaiting_form') {
        const closed = await closeFormWait(original);
        return res.status(202).json({ accepted: true, run: redactRunForViewer(closed, userId) });
    }
    // A run paused on an approval has no executing pod to honour a cancel
    // flag — withdrawing IS the cancel: it closes the pending approval row
    // (so the inbox agrees), notifies whoever was asked, and flips the run.
    if (original.status === 'awaiting_approval') {
        const approvalService = require('../../automation/approvalService');
        const approval = await approvalService.ensureApprovalForRun(original);
        if (!approval) return res.status(409).json({ error: 'Run is not awaiting approval.' });
        const { code, body, closedRun } = await approvalService.withdraw({
            approval, deciderId: userId, reason: req.body.reason, source: 'builder',
        });
        if (code !== 200) return res.status(code).json(body);
        if (!closedRun) return res.status(409).json({ error: 'The waiting run changed.' });
        return res.status(202).json({ accepted: true, run: redactRunForViewer(closedRun, userId) });
    }
    const runner = require('../../core/automationRunner');
    const updated = await runner.requestCancel(original.id);
    if (!updated) return res.status(409).json({ error: 'Could not confirm the stop request. Refresh the run status.' });
    return res.status(202).json({ accepted: true, run: redactRunForViewer(updated, userId) });
});

/**
 * Legacy first-run previews. New activations no longer ask for one.
 * An omitted decision still means approve for already deployed clients.
 */
router.post('/runs/:id/approve', validate({ body: ApproveRunBody }), async (req, res) => {
    const userId = req.session.user.id;
    const run = await automationStore.getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Not found' });
    if (!await runAccess(req, res, run, 'edit')) return;
    if (run.status !== 'awaiting_confirm') return res.status(400).json({ error: 'Run is not awaiting confirmation' });
    const a = await automationStore.getAutomation(run.automationId);
    if (!a) return res.status(404).json({ error: 'Automation not found' });

    if (!await automationAccess.guard(req, res, a, 'edit')) return;
    const { decision, reason } = req.body;
    if (decision === 'reject') {
        const summary = reason ? `First-run confirmation declined: ${reason}` : 'First-run confirmation declined — the automation was not run live.';
        const closed = await automationStore.updateRun(run.id, {
            status: 'cancelled', summary, finishedAt: new Date().toISOString(), outcome: null,
        }, { status: 'awaiting_confirm' });
        if (!closed) return res.status(409).json({ code: 'run_changed', error: 'The preview was already decided.' });
        const fresh = await automationStore.getRun(run.id);
        require('../../core/runEventBus').emitRunClosed(run, { status: 'cancelled', summary });
        return res.json({ accepted: true, decision, run: redactRunForViewer(fresh, userId) });
    }

    const live = require('../../core/automationRunner/definitionForRun').automationForRun(a, { mode: 'live', triggerKind: 'manual' });
    if (!a.needsFirstRunConfirm || a.userId !== run.userId || live.version !== run.version) {
        return res.status(409).json({ code: 'run_changed', error: 'This preview no longer matches the automation. Start a new run.' });
    }
    // Clearing the gate and creating the child are a single conditional
    // transaction after the runner has checked the owner's current rights.
    const runner = require('../../core/automationRunner');
    const result = await startCapped(onRunCreated => runner.executeAutomation({ ...live, needsFirstRunConfirm: false }, {
        triggerKind: 'manual', mode: 'live', startedByUserId: userId, onRunCreated,
        handoff: { kind: 'confirm', id: run.id },
    }), { respond: 'created', label: 'automation/confirm' });
    const runId = result.kind === 'pending' ? result.runId : result.run.id;
    require('../../core/runEventBus').emitRunClosed(run, { status: 'success', continuedBy: runId });
    return res.json({ accepted: true, decision: 'approve', runId });
});

/**
 * §28 — Direct HTTP start of an agent-callable automation, by a PERSON.
 * Nothing in the product calls it: agents start automations in-process via
 * agentCallableTools.dispatchAgentCallableTool, where bindings and grants live.
 * A session names a person, not an agent, so no binding can be checked here and
 * the strict body refuses a claimed `callerAgentId`. The gate is the `run`
 * right, exactly what POST /:id/run grants; a binding never widens what a
 * person may do. Runs as the owner; the person is recorded in startedByUserId.
 * Body: { args }. Returns the final step output verbatim.
 */
router.post('/:id/agent-invoke', runTriggerLimiter, validate({ body: AgentInvokeBody }), async (req, res) => {
    const userId = req.session.user.id;
    // The LIVE definition decides whether the automation is agent-callable, and
    // is what runs (handoff 5).
    const automation = require('../../core/automationRunner/definitionForRun').automationForRun(
        await automationStore.getAutomation(req.params.id), { mode: 'live' });
    if (!automation) throw new HttpError(404, 'automation_not_found', 'Automation not found.');
    const access = await automationAccess.guard(req, res, automation, 'start');
    if (!access) return;
    await assertStartAccess(automation, access, false, userId);
    const trigger = automation.definition?.trigger;
    if (!trigger || trigger.kind !== 'agent_call') {
        throw new HttpError(409, 'not_agent_callable', 'Automation is not declared as agent-callable. Set trigger.kind = "agent_call".');
    }
    if (!automation.isActive) {
        throw new HttpError(409, 'automation_inactive', 'Automation is paused. Activate it first.');
    }
    const args = req.body.args;
    const runner = require('../../core/automationRunner');
    const result = await runner.executeAutomation(automation, {
        triggerKind: 'agent_call',
        triggerPayload: args,
        mode: 'live',
        startedByUserId: userId,
    });
    res.json({ ok: true, output: result?.lastOutput ?? null });
});

// A sample tests the flow without sending to the public webhook or
// touching its delivery history. The real route alone verifies a sender.
router.post('/:id/webhook/:slug/test', runTriggerLimiter, validate({ body: WebhookTestBody }), async (req, res) => {
    const automation = await automationStore.getAutomation(req.params.id);
    if (!automation) return res.status(404).json({ error: 'Not found' });
    if (!await automationAccess.guard(req, res, automation, 'edit')) return;
    assertCurrentDraft(automation, req.body.expectedRevision);
    if (Buffer.byteLength(JSON.stringify(req.body.triggerPayload ?? {})) > 256 * 1024) {
        return res.status(413).json({ error: 'Webhook samples are limited to 256 KiB.', code: 'sample_too_large' });
    }
    const addresses = await automationStore.getWebhooksForAutomation(automation.id);
    const webhook = addresses.find(row => row.id === req.params.slug);
    if (!webhook) return res.status(404).json({ error: 'Webhook not found' });
    return runDry(req, res, automation, req.session.user.id, webhook);
});

module.exports = router;
