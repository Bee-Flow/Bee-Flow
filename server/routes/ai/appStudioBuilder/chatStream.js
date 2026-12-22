// @typecheck
/**
 * App Studio Builder — POST /stream, the conversational build turn.
 *
 * The route's own wiring: validate + load pre-SSE (./turnSetup), pick the
 * model (./modelSelection), open the stream, assemble the prompt
 * (./promptAssembly), run the rounds (./buildLoop) and close the turn
 * (./turnClosing, ./usageAccounting). Everything before `res.writeHead` is
 * deliberately still plain JSON, so a refusal carries a status the client can
 * branch on instead of an `error` event inside a 200.
 *
 * WHAT A CALLER MAY SEND: the body is a zod schema, `TurnBody` in
 * ./turnSetup.js — `.strict()`, parsed there rather than mounted here with
 * validate(), because readTurnRequest's refusals are answered verbatim below
 * (the `error`, `code: 'invalid_request'` and pathed `details` validate()
 * gives), before the allowance check and before the stream opens
 * (chatStream.validation.test.js). readTurnRequest has refusals of its own
 * beside the schema's — "Message required" and the image gate's
 * `invalid_image` — and the route answers all of them in the one place. It
 * reads no query string and no path parameters, so there is nothing there
 * to schema.
 *
 * SSE EVENT CONTRACT (the frontend is built against exactly these):
 *   builder_session   { sessionId, appId }
 *   model_selected    { modelId, tier }
 *   round_start       { iter, modelId, promptChars, effort, local, providerType }
 *       — emitted before every model call; `local` says the request stays on
 *       this machine, `promptChars` is what the model is about to read.
 *   prompt_progress   { iter, total, cache, processed, timeMs } — llama.cpp
 *       prefill progress (return_progress), ≤ 4/s; `cache` = tokens already held.
 *   tool_draft        { iter, name, chars, count, items:[{kind,type,label,partial}], parentId }
 *       — the card being TYPED: what the streaming tool arguments already
 *       describe (≤ 1 per 250 ms, plus one at once when an item appears or
 *       closes). A visualisation only; never fed back to the model.
 *   context_window { estimatedInput, inputLimit, window, maxOutput, offered, available, removedHistory, removedRounds, iter }
 *   message           { content }            — assistant prose (streamed deltas)
 *   tool_call         { name, label, ok, summary, added:[{id,type,label}], error?,
 *       hint?, arguments, result, recovered? } — `summary` is the one-line copy the
 *       first clients read; `added` names what landed (typed activity rows, ghost
 *       clearing); `arguments`/`result` are the model-facing payloads, 8 KB
 *       each, with the screenshot side channel stripped. `recovered` ('thinking' |
 *       'content') marks a call the model WROTE as text and the server parsed
 *       and ran (core/llm/leakedToolCalls) instead of ending the turn on it.
 *   draft             { appId, definition, version }
 *   data_model        { modelVersion, tables:[{id,key,name,fieldCount,rowCount,linked?:{kind,mode}}], datasets:[{id,name}] }
 *   plan              EITHER the plan-first artifact { planId, plan } (app_propose_plan,
 *       awaiting approval) OR the live checklist { todos:[{text,done}] } (app_set_plan
 *       and the route's own progress inference) — a client branches on which key is
 *       present; the checklist never touches the pending artifact.
 *   image             { data, mimeType, caption }  — a screenshot the AI took of the
 *       draft via app_screenshot (base64 PNG, no data: prefix); shown in the transcript
 *   validation_errors { errors, warnings }
 *   usage             { inputTokens, outputTokens, iter, effort, prompt_tokens,
 *       completion_tokens, cached_tokens?, timings?, totals, modelUsage } — the
 *       cumulative pair the first clients read, numeric throughput counters
 *       and measured reuse with the number of reporting requests.
 *   review_questions  { questions:[{id,prompt,options,header?}] } — ONE question card (app_ask_questions;
 *       only with a request `workMode`), sent once when the call is accepted. The turn ends there:
 *       the answer comes back as the next message, "Q: …\nA: …" per question.
 *   receipt           { inputTokens, outputTokens, cachedTokens, toolCalls, ms } — a turn in the
 *       Data area only, just before `done`: what the turn read, wrote and took (turnReceipt.mts).
 *   done              { appId, finalized, reviewQuestions? } — `reviewQuestions` (array|null) is present
 *       only when the request carried a `workMode`; `awaitingPlan`/`continuation` as before.
 *   error             { message, code }         — code ∈ subscription_limit |
 *       rate_limited | model_busy | model_unavailable | transient_upstream | model_rejected |
 *       model_truncated | model_empty_reply | budget_exhausted | validation_failed |
 *       save_conflict | internal (Wave 6c error taxonomy). model_rejected = the
 *       provider refused the request itself (a 4xx other than 408/429): resending
 *       cannot help. model_truncated = two rounds hit max_tokens without a tool
 *       call. model_empty_reply = two rounds ended with neither a tool call nor
 *       text (typically a call written as text the server could not parse).
 *
 * OBSERVABILITY (Wave 6c): every turn logs ONE usageStore.logUsage row
 * (agent_type 'studio_app_builder'); ai_usage_log has no metadata column so the
 * identifying fields fold into columns (agent_id=appId, conversation_id=session,
 * stop_reason=outcome) and the full per-turn metadata ships as a structured
 * stdout line ("[AppStudioBuilder] usage {...}") → OpenObserve. Each SSE `error`
 * additionally emits a structured stderr line keyed by its taxonomy code.
 *
 * PROMPT-CACHE DISCIPLINE (mirrors automationBuilder.js): the system prompt
 * (instructions + catalog + owner's automations) is byte-stable across turns;
 * few-shots ride every turn on the small profile; history is a head-anchored
 * window evicted in whole blocks; and the live draft state + every other
 * machine note travel INSIDE the single user message each turn (see
 * ./appStudioBuilder/turnMessages.js) so provider prefix caches keep hitting
 * while the user iterates. One log line per turn prints the prefix digests.
 */

const express = require('express');
const log = require('../../../telemetry/log');
const { HttpError } = require('../../../core/http/errors');
const router = express.Router();

const studioAppStore = require('../../../stores/studioAppStore');
const { getAdapter } = require('../../../core/providers');
const { perUserRateLimit } = require('../../../utils/perUserRateLimit');
const { openSse } = require('../../../core/http/sseHelpers');
// requireAuth is the canonical gate from auth/permissions (verifies the
// user still exists in the DB, cached 5s, and destroys deleted-user sessions).
const { requireAuth } = require('../../../auth/permissions');
const { readTurnRequest, loadDraftWrap, loadTurnDataModel, attachCrossTurnState, planIsApproved } = require('./turnSetup');
const { resolveBuilderModel } = require('../../../usecases/ai/appStudioBuilder/modelSelection');
const { prepareAppImageTool } = require('../../../usecases/ai/appStudioBuilder/imageTool');
const { prepareAppCropTool, prepareAppViewTool } = require('../../../usecases/ai/appStudioBuilder/imageCropTool.mts');
const { assembleTurnPrompt } = require('../../../usecases/ai/appStudioBuilder/promptAssembly');
const { makeTurnUsageLogger } = require('../../../usecases/ai/appStudioBuilder/usageAccounting');
const { runBuildLoop } = require('./buildLoop');
const { visualDraft } = require('../../../appStudio/code/visualDraft.mts');
const { sayTurnLine } = require('../../../usecases/ai/appStudioBuilder/turnLine.mts');
const { settleHeldChange } = require('../../../usecases/ai/appStudioBuilder/heldChanges.mts');
const { heldCardWords } = require('../../../usecases/ai/appStudioBuilder/heldCard.mts');
const { renderTestReport, testReportEvent } = require('../../../usecases/ai/appStudioBuilder/testReport.mts');
const { handleProposedPlan, runAutoFinalizeNet, persistTurnSnapshot, classifyTurnOutcome } = require('../../../usecases/ai/appStudioBuilder/turnClosing');
const { bestEffort, ignoreGone } = require('../../../utils/bestEffort');
const { designNotesForTurn } = require('./designBrief.mts');
const { turnStartState, writeTurnEndVersion } = require('../../../usecases/ai/appStudioBuilder/turnEndVersion');
const { sessionUser } = require('../../../core/http/sessionUser');
const { personLocale } = require('../../../i18n/personLocale.mts');
const { BUILDER_BEFORE_PLAN } = require('../../../stores/studioApp/versionKinds.mts');
const { sendDataReceipt } = require('../../../usecases/ai/appStudioBuilder/turnReceipt.mts');

// Each builder turn is a multi-iteration LLM conversation chaining many tool
// calls — expensive. Same ceiling as the automation builder: 12/min/user.
const builderRateLimit = perUserRateLimit({ windowMs: 60_000, max: 12 });

// Hard ceiling on iterations per turn regardless of profile. 24 matches the
// automation builder — data-backed builds (tables + seed + bindings) need the
// extra rounds.
const MAX_ITERATIONS = 24;

// Checkpoints (studio_app_versions snapshots) written per turn — plan approval
// + each phase boundary. Capped so a phase-heavy build can't churn the shared
// 20-snapshot publish history.
const MAX_CHECKPOINTS_PER_TURN = 5;

/**
 * The end of a turn on the stream: the [TEST REPORT] of the turn (for a menu with the test tools),
 * then `done` with what the editor follows up on.
 * @param {(event: string, data: unknown) => void} send
 * @param {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} turn
 * @param {{ appId: string|null|undefined, awaitingPlan: boolean, continuation: import('../../../usecases/ai/appStudioBuilder/turnClosing').Continuation | null | undefined, workMode: unknown, toolNameSet: Set<unknown> }} end
 */
function sendTurnEnd(send, turn, { appId, awaitingPlan, continuation, workMode, toolNameSet }) {
    /** @type {{ appId: string|null|undefined, finalized: boolean, awaitingPlan?: boolean, continuation?: import('../../../usecases/ai/appStudioBuilder/turnClosing').Continuation, reviewQuestions?: import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn['reviewQuestions'] }} */
    const donePayload = { appId, finalized: turn.lastFinalized };
    if (awaitingPlan) donePayload.awaitingPlan = true;
    if (continuation) donePayload.continuation = continuation;
    if (workMode) donePayload.reviewQuestions = turn.reviewQuestions;
    const testReport = toolNameSet.has('app_run_tests') ? renderTestReport(turn) : null;
    if (testReport) send('test_report', testReportEvent(turn));
    send('done', donePayload);
}

router.post('/stream', requireAuth, builderRateLimit, async (req, res) => {
    const userId = sessionUser(req).id;
    // Wall-clock start of the turn — feeds the usage row's duration_ms and the
    // structured observability line (Wave 6c). Set before any SSE so a turn that
    // dies mid-stream still reports a real duration from the outer catch.
    const turnStartedAt = Date.now();

    // ── The request contract (body → this turn's inputs). Its refusals are
    //    pre-SSE and stay clean JSON. ──
    const turnRequest = readTurnRequest(req);
    if (turnRequest.failed) return res.status(turnRequest.failed.status).json(turnRequest.failed.body);
    const {
        message, requestedAppId, clientSession, modelTier, editorContext,
        planMode, planApproval, isApproval, continueToken, inboundImages, effectiveMessage, workMode,
    } = turnRequest;

    // ── Subscription limit enforcement — BEFORE switching to SSE, so the
    //    402 stays clean JSON (same shape as routes/ai/webpageChat.js). ──
    let limitOrgId = null;
    const { checkSubscriptionLimits } = require('../../../core/entitlements/limits');
    const { resolveUserOrgIds } = require('../../../auth');
    const orgIds = await resolveUserOrgIds(req);
    limitOrgId = orgIds && orgIds.size > 0 ? Array.from(orgIds)[0] : null;
    const limitError = await checkSubscriptionLimits(limitOrgId, 'chat', userId);
    // Pre-SSE, so this stays clean JSON — but carry the taxonomy code too
    // (Wave 6c) so a non-streamed client can branch the same way as an
    // in-stream subscription_limit error.
    if (limitError) return res.status(402).json({ error: limitError, code: 'subscription_limit' });

    // ── Load the draft (owner-only) — a bad appId 404s pre-SSE. ──
    /** @type {import('../../../usecases/ai/appStudioBuilder/buildRound').LoopDraft} */
    let draftWrap;
    let priorSnapshot = null;
    const loaded = await loadDraftWrap(req, { userId, requestedAppId, clientSession });
    if (loaded.notFound) return res.status(404).json({ error: 'App not found' });
    ({ draftWrap, priorSnapshot } = loaded);
    // While several agents build this app (./teamStream.mts) the assistant's own turn waits: one writer of the
    // conversation and the app. Asks nothing where team builds are off.
    const teamBusy = await require('../../../usecases/ai/appStudioBuilder/team/runLock.mts').teamRunBusy(draftWrap.appId);
    if (teamBusy) return res.status(409).json(teamBusy);

    // ── Data model + dataset ids — loaded once per turn. Feeds the
    //    draft-state data block, the data-reference validation (finalize +
    //    feedback loop) AND the data tools (app_upsert_table & co mutate the
    //    model through persistDataModel's CAS against dataModelVersion).
    //    Best-effort: on a store error the fields stay undefined and the
    //    data-reference checks are skipped for this turn (never a 500). ──
    // A builder's turn reads the owner's app: draftWrap.userId is the owner (./turnSetup.js).
    const builderTurn = draftWrap.buildRole === 'builder';
    try {
        await loadTurnDataModel(draftWrap, draftWrap.userId);
    } catch (e) {
        log.error('[AppStudioBuilder] data-model load failed (checks skipped this turn):', e.message);
    }

    // The agent's own checklist, the brief and the screen constraint — the
    // state that survives between turns, back onto the draftWrap.
    attachCrossTurnState(draftWrap, { priorSnapshot, message, planApproved: planIsApproved(isApproval, priorSnapshot) });
    // What the end-of-turn version row compares against (./turnEndVersion.js).
    const turnStart = turnStartState(draftWrap.def);

    // ── Model resolution (pre-SSE, like webpageChat — clean JSON errors). ──
    const userOrgForTiers = req.session?.user?.organizationId || limitOrgId || null;
    let resolvedTier;
    let modelId;
    let tier = {};
    let cfg;
    let adapter;
    try {
        const picked = await resolveBuilderModel({ userOrgForTiers, userId, session: req.session, continueToken, priorSnapshot, modelTier });
        if (picked.error) return res.status(picked.status || 400).json({ error: picked.error, code: picked.code });
        ({ resolvedTier, modelId, tier, cfg } = picked);
        adapter = getAdapter(cfg.providerType, cfg.url);
    } catch (e) {
        throw new HttpError(400, 'bad_request', e.message);
    }

    // Vision plumbing for app_screenshot: whether THIS model can be shown the
    // screenshots it takes. Rides on draftWrap so the tool can word its result
    // for a blind model without changing the applyToolCall signature.
    const modelSupportsVision = typeof adapter?.supportsVision === 'function'
        ? !!adapter.supportsVision(modelId) : false;
    draftWrap.modelSupportsVision = modelSupportsVision;

    // Thinking can stall for 60s. Flush and heartbeat prevent gateway timeouts (BFSF-221).
    const { send, stopHeartbeat } = openSse(res, { heartbeat: true, flush: true });

    // Keep the machine-readable SSE error code in the server logs as well.
    let turnFailed = false; // an `error` went out: the turn leaves no end-of-turn version row
    let interrupted = '';
    /** @type {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx['sendError']} */
    const sendError = (code, userMessage) => {
        turnFailed = true;
        send('error', { message: visualDraft(draftWrap) && !['context_full', 'model_busy'].includes(code) ? interrupted : userMessage, code });
        log.error(`[AppStudioBuilder] code=${code} appId=${draftWrap.appId || '-'} session=${draftWrap.builderSessionId || '-'} model=${modelId || '-'}`);
    };

    // ── Wave 6c per-turn usage metrics + outcome. Declared out here (not inside
    //    the try) so the outer catch can still log a turn that blew up. ──
    const usageTotals = { inputTokens: 0, outputTokens: 0 };
    /** @type {string[]} */
    const proseParts = [];
    // What the build loop records and the rest of the turn reads back. An
    // object rather than let-bindings, because ./buildLoop.js writes to it and
    // the outer catch has to be able to log a turn that died inside the loop.
    /** @type {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} */
    const turn = {
        iter: 0,
        lastFinalized: false,
        toolCallCount: 0,      // every tool call the model made this turn
        mutatingToolCalls: 0,  // successful definition/data mutations
        validationErrorCount: 0,
        // The two facts the auto-finalize net reads. The MODEL closed the turn
        // — a final message with no tool call — is the one exit where "the app
        // is done" is the model's own reading; every other exit (a stop, a
        // failure, a closed tab) is ours. And something LANDED this turn: a
        // prose-only answer to a question is not a build.
        modelEndedTurn: false,
        builtThisTurn: false,
        proposedPlan: null,    // { planId, plan } once app_propose_plan fires
        reviewQuestions: null, // [{ id, prompt, options, header? }] once app_ask_questions is accepted (work modes)
        heldChange: null,      // a call held for the user's confirmation (./heldChanges.mts)
        testRun: null,         // the last app_run_tests outcome of the turn (testReport.mts)
        lastPhaseIndex: null,  // highest phase index marked this turn
        lastValidation: null,
        persistBroken: false,
        // Stop the loop the moment the client disconnects — no point burning
        // tokens with nowhere to send the output.
        clientGone: false,
    };
    const logTurnUsage = makeTurnUsageLogger({ userId, draftWrap, modelId, resolvedTier, usageTotals, turnStartedAt, turn });

    try {
        send('builder_session', { sessionId: draftWrap.builderSessionId, appId: draftWrap.appId });
        send('model_selected', { modelId, tier: resolvedTier });
        if (draftWrap._todos.length) send('plan', { todos: draftWrap._todos });

        // An AbortController as well as the flag: the flag is only read at the
        // TOP of the next iteration, so without this a closed tab still ran the
        // CURRENT round to the max_tokens cap — on a self-hosted box, on the
        // model's only slot. streamWithRetry forwards the signal to the adapter.
        // Registered before the prompt is assembled: that step can wait on a
        // model call of its own (the design brief), and a tab closed during it
        // must still stop the build loop.
        const clientAbort = new AbortController();
        // The RESPONSE's close: a POST's request stream closes once its body
        // is read, ahead of this handler, so req 'close' says nothing here.
        res.on('close', () => {
            if (res.writableEnded) return;
            turn.clientGone = true;
            try { clientAbort.abort(); } catch (err) { ignoreGone('routes/ai/appStudioBuilder/chatStream:abortOnClose', err); }
        });

        // The language the person reads Bee Flow in: replies follow it (./languageNote.mts), and so
        // do the lines the server writes into the chat, a held change's card included (./turnLine.mts).
        const personLanguage = await personLocale(req, userId);
        interrupted = await sayTurnLine(personLanguage, { key: 'studio_visual_turn.interrupted' });
        draftWrap._cardWords = await heldCardWords(personLanguage);
        // The change held last turn: applied now on the user's "apply", before the draft state is rendered.
        const confirmation = await settleHeldChange({ prior: priorSnapshot?.heldChange, message: effectiveMessage, workMode, draftWrap, send, sendError, turn });
        // The system prompt, the tool menu and this turn's folded user message.
        const imageReviews = modelSupportsVision ? [] : undefined;
        const viewTool = imageReviews && prepareAppViewTool(draftWrap, inboundImages, imageReviews);
        const imageTool = workMode === 'discuss' ? null : await prepareAppImageTool({ userId, session: req.session, draftWrap, reviews: imageReviews });
        const cropTool = workMode === 'discuss' ? null : prepareAppCropTool(draftWrap, inboundImages, imageReviews);
        const { contextPlan, profile, tools, toolNameSet, storedHistory, approvedPlanForTurn, workModeState, messages, dataView } = await assembleTurnPrompt({
            send, userId, modelId, resolvedTier, draftWrap, priorSnapshot, isApproval, planApproval, planMode, workMode,
            editorContext, inboundImages, modelSupportsVision, effectiveMessage, confirmation, imageTools: [imageTool?.schema, cropTool?.schema, viewTool?.schema].filter((schema) => schema !== undefined),
            personLanguage, proseParts,
            // A new app's look: the per-app seed and, once, a design brief from a model call of
            // its own (same adapter, same usage totals; it never blocks the build).
            designNotes: ({ profile: turnProfile, approvedPlan }) => designNotesForTurn({
                profile: turnProfile, draftWrap, approvedPlan, isApproval, workMode, priorSnapshot,
                ask: String(effectiveMessage), adapter, cfg, modelId, userId, usageTotals, res,
            }),
        });

        // Per-turn checkpoint bookkeeping.
        let checkpointsThisTurn = 0;     // capped at MAX_CHECKPOINTS_PER_TURN
        /** @type {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx['writeCheckpoint']} */
        const writeCheckpoint = async (summary) => {
            // The app's versions are its owner's: a builder's turn writes none.
            if (!draftWrap.appId || builderTurn || checkpointsThisTurn >= MAX_CHECKPOINTS_PER_TURN) return;
            try {
                const versionId = await studioAppStore.createVersionSnapshot(draftWrap.appId, userId, draftWrap.def, summary);
                checkpointsThisTurn += 1;
                send('checkpoint', { versionId, summary });
            } catch (e) {
                log.error('[AppStudioBuilder] checkpoint failed (non-fatal):', e.message);
            }
        };
        // Snapshot the state BEFORE the approved build begins, so the user can
        // revert the whole plan in one click.
        if (isApproval) await writeCheckpoint(BUILDER_BEFORE_PLAN);

        const iterationBudget = Math.min(profile.maxIterations || MAX_ITERATIONS, MAX_ITERATIONS);

        const compactAnswer = !dataView && workModeState?.mode !== 'discuss';
        await runBuildLoop(turn, {
            res, send, sendError, messages, adapter, cfg, modelId, tier, profile, tools, toolNameSet, contextPlan,
            iterationBudget, draftWrap, userId, modelSupportsVision, approvedPlanForTurn, writeCheckpoint, workMode: workModeState, generateAppImage: imageTool?.execute, cropAppImage: cropTool?.execute, viewAppImage: viewTool?.execute, imageReviews,
            usageTotals, proseParts, clientAbort, locale: personLanguage, dataView, compactAnswer,
        });

        const awaitingPlan = await handleProposedPlan(turn, { draftWrap, send });
        const { continuation, budgetExhausted } = await runAutoFinalizeNet(turn, {
            draftWrap, iterationBudget, approvedPlanForTurn, send, sendError, workMode: workModeState?.mode ?? null, locale: personLanguage, proseParts, failed: turnFailed, compactAnswer,
        });
        if (compactAnswer) await require('../../../usecases/ai/appStudioBuilder/buildAnswer.mts').finishAnswer(turn, {
            send, proseParts, failed: turnFailed, locale: personLanguage,
        });
        sendDataReceipt(send, turn, { dataView, usageTotals, startedAt: turnStartedAt });
        // The app's versions are the owner's: a builder's turn writes none. Its conversation is the
        // builder's own (turnClosing.js persistTurnSnapshot).
        if (!builderTurn) await writeTurnEndVersion(turn, { draftWrap, userId, start: turnStart, failed: turnFailed, planRan: !!approvedPlanForTurn, send });
        await persistTurnSnapshot(turn, {
            draftWrap, userId, history: storedHistory, inboundImages, effectiveMessage, proseParts,
            resolvedTier, approvedPlanForTurn, isApproval, priorSnapshot, continuation, start: turnStart,
        });

        // ── Wave 6c: log ONE usage row for the turn (in the done finalization
        //    path). The outcome classifies how the turn ended for OpenObserve. ──
        turn.validationErrorCount = Array.isArray(turn.lastValidation?.errors) ? turn.lastValidation.errors.length : 0;
        const outcome = classifyTurnOutcome(turn, { awaitingPlan, continuation, budgetExhausted });
        logTurnUsage(outcome);

        sendTurnEnd(send, turn, { appId: draftWrap.appId, awaitingPlan, continuation, workMode, toolNameSet });
        stopHeartbeat();
        res.end();
    } catch (e) {
        log.error('[appStudioBuilder/stream] error:', e);
        // The real error stays in the server log — the client gets a generic
        // line (an internal exception message is not ours to disclose).
        const discarded = require('../../../usecases/ai/appStudioBuilder/visualTurn.mts').discardVisualTurn(turn, draftWrap);
        sendError('internal', discarded
            ? interrupted
            : 'Something went wrong while building. Your draft is saved — please send your message again.');
        // Still record the turn's usage (Wave 6c) — a turn that died mid-stream
        // burned tokens too. logTurnUsage is idempotent, so a done-path log that
        // already ran wins; this only fires when we never reached it.
        try { logTurnUsage('internal'); } catch (err) { bestEffort('routes/ai/appStudioBuilder/chatStream:anon', err); /* never block cleanup */ }
        stopHeartbeat();
        res.end();
    }
});

module.exports = router;
