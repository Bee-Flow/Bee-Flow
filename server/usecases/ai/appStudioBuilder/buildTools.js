// @typecheck strict
/**
 * App Studio Builder build loop: running one round's tool calls. Each call is
 * applied (the plan tool is the route's own), annotated, reported over SSE,
 * persisted after a mutation, and checked against the repeat ladder (rung 3
 * and 3b); after the round, the screenshots go to a vision model and a
 * mutated draft is validated. Split out of buildLoop.js; behaviour unchanged.
 *
 * `ctx` is the collaborators runBuildLoop was handed; `ls` the loop state.
 */

const crypto = require('crypto');
const { validateAppDefinition } = require('../../../appStudio/validate');
const { MUTATING_TOOLS, DATA_MODEL_TOOLS, isTableMigrationPreview, savesDraftAfter, applyToolCall, persistDraft } = require('../../../appStudio/builderTools');
const { mergePlanTodos, applyPlanMarkDone, planEcho } = require('../../../core/llm/planChecklist');
const { inferAppPlanProgress } = require('./planProgress');
const { toolCallEvent } = require('./toolCallEvents');
const { dataModelEvent } = require('./dataModelEvent');
const { draftEvent } = require('./draftEvent.mts');
const { recordStep } = require('./turnRecord.mts');
const { saveAfterCall } = require('./saveAfterCall.mts');
const { prepareVisualCall, noteVisualCall, stopVisualTurn } = require('./visualTurn.mts');
const { visualDraft } = require('../../../appStudio/code/visualDraft.mts');
const { builderPhaseSummary } = require('../../../stores/studioApp/versionKinds.mts');
const { renderValidationNote } = require('./turnLoop');
const { gateWorkModeCall, askQuestions, asksFirst, isDataPreview } = require('./workMode.mts');
const { heldWait, gateConfirmable, holdProposal, runBuilderCall } = require('./heldChanges.mts');
const { isBuilderTurn, builderTurnRefusal } = require('../../../appStudio/builderTools/builderTurnRights.mts');
const { markHeldForOwner, tellHeldForOwner } = require('./builderSaves.mts');
const { readToolGuide } = require('./toolGuide.mts');
const { deferredRead, noteDryRun } = require('./team/screenProgress.mts');
const { modelToolContent } = require('./modelToolContent.mts');
const { trackRepair } = require('./testRepair.mts');
const { APP_IMAGE_TOOL, runAppImageTool } = require('./imageTool');
const { APP_CROP_IMAGE, APP_VIEW_IMAGE } = require('./imageCropTool.mts');
const log = require('../../../telemetry/log');
const { stopForGoneClient } = require('./clientGone');
const { readCallArgs, addCallHints } = require('./callArgs.mts');

/**
 * @typedef {import('./turnClosing').BuilderTurn} BuilderTurn
 * @typedef {import('./buildRound').BuildCtx} BuildCtx
 * @typedef {import('./buildRound').LoopState} LoopState
 * @typedef {import('./buildRound').RepeatedStop} RepeatedStop
 * @typedef {NonNullable<import('./buildRound').RoundResponse['toolCalls']>[number] & { _recovered?: boolean, _recoveredFrom?: string }} RoundToolCall
 * @typedef {import('./toolCallEvents').ToolResult & {
 *   validation?: { ok?: boolean, errors?: unknown[], warnings?: unknown[] },
 *   plan?: unknown, presented?: boolean, _repeated?: number,
 *   alreadyAdded?: RepeatedStop['alreadyAdded'],
 *   _plan?: { markedDone: number[], next: string|null },
 * }} CallResult
 */

const TOOL_REFUSAL_STREAK_MAX = 4; // consecutive refusals of one tool that end the turn (rung 3b)

/**
 * The model's own to-do list (route-handled). The full-list form replaces it
 * and keeps the ticks the build already earned (2026-09-13: a verbatim
 * resend reset 0/6 twice); the cheap markDone form flips items. The echo
 * carries the LIST with indices: it is the model's only cross-round memory
 * of its plan.
 * @param {import('../../../appStudio/builderTools').ToolArgs} args
 * @param {BuildCtx} ctx
 * @returns {CallResult}
 */
function setPlan(args, ctx) {
    const { draftWrap, send } = ctx;
    if (Array.isArray(args.todos) && args.todos.length) {
        const merged = mergePlanTodos(draftWrap._todos || [], args.todos);
        draftWrap._todos = merged.todos;
        /** @type {CallResult} */
        const toolResult = planEcho(merged.todos);
        if (merged.unchanged) toolResult.note = 'Plan unchanged — these items were already recorded; done flags kept. Do not resend the plan; continue with `next`.';
        else send('plan', { todos: merged.todos });
        return toolResult;
    }
    const todos = applyPlanMarkDone(draftWrap._todos || [], args.markDone);
    draftWrap._todos = todos;
    send('plan', { todos });
    return planEcho(todos);
}

/**
 * app_ask_questions (work modes): the refusal, or the accepted question card.
 * Accepting sends `review_questions` once and records the questions on the
 * turn; the loop ends the turn after the round.
 * @param {unknown} args
 * @param {BuilderTurn} turn
 * @param {BuildCtx} ctx
 * @returns {CallResult}
 */
function askQuestionsCall(args, turn, ctx) {
    const wm = /** @type {NonNullable<BuildCtx['workMode']>} */ (ctx.workMode); // read as the loop set it
    const outcome = askQuestions(args, { mode: wm.mode, approved: wm.approved, closed: wm.closed });
    if ('error' in outcome) return { error: outcome.error };
    turn.reviewQuestions = outcome.questions;
    ctx.send('review_questions', { questions: outcome.questions });
    return outcome.result;
}

/**
 * The Data area has no plan card. A change there must lead to a confirmation
 * or a refusal before approval. Only the server-selected menu applies.
 * @param {string} name
 * @param {unknown} args
 * @param {BuilderTurn} turn
 * @param {BuildCtx} ctx
 * @returns {CallResult|null}
 */
function dataPlanCall(name, args, turn, ctx) {
    if (!ctx.toolNameSet.has(name)) return { error: 'Use only the tools available in this data view.' };
    if (name === 'app_ask_questions') return askQuestionsCall(args, turn, ctx);
    if (isDataPreview(name, args)) return null;
    return gateConfirmable(name, args, turn, ctx) ?? { error: 'Propose the change for the user to apply, or ask them to switch to Build mode.' };
}

/**
 * A question or plan card ends the turn, including later calls in the same round.
 * @param {string} name
 * @param {unknown} args
 * @param {BuilderTurn} turn
 * @param {BuildCtx} ctx
 * @returns {CallResult|null}
 */
function workModeCall(name, args, turn, ctx) {
    if (turn.reviewQuestions) return { error: 'Wait for the user to answer the questions before continuing.' };
    if (turn.proposedPlan) return { error: 'You already proposed a plan this turn: wait for the user to approve it.' };
    const wm = ctx.workMode;
    if (!wm) return null;
    if (ctx.dataView && asksFirst(wm.mode) && !wm.approved) return dataPlanCall(name, args, turn, ctx);
    const refusal = gateWorkModeCall(name, wm.mode, wm.approved);
    if (refusal) return { error: refusal };
    return name === 'app_ask_questions' ? askQuestionsCall(args, turn, ctx) : null;
}

/**
 * Tick the checklist from what the call DID. The small local models never
 * send markDone; the owner watched a finished app sit at 0/6. Additive only,
 * and `_plan` rides the result so the model reads its progress.
 * @param {string} name
 * @param {import('../../../appStudio/builderTools').ToolArgs} args
 * @param {CallResult} toolResult
 * @param {BuildCtx} ctx
 */
function tickPlanFromCall(name, args, toolResult, ctx) {
    const { draftWrap, send } = ctx;
    if (name === 'app_set_plan' || !Array.isArray(draftWrap._todos) || !draftWrap._todos.length) return;
    const ticked = inferAppPlanProgress(draftWrap._todos, { name, args, result: toolResult });
    if (!ticked.length) return;
    draftWrap._todos = applyPlanMarkDone(draftWrap._todos, ticked);
    send('plan', { todos: draftWrap._todos });
    if (toolResult && typeof toolResult === 'object') {
        toolResult._plan = { markedDone: ticked, next: (draftWrap._todos.find((t) => !t.done) || {}).text || null };
    }
}

/**
 * Persist + emit after a successful call, per tool; returns whether the draft mutated.
 * @param {BuilderTurn} turn
 * @param {string} name
 * @param {CallResult} toolResult
 * @param {BuildCtx} ctx
 * @returns {Promise<boolean>}
 */
async function afterSuccessfulCall(turn, name, toolResult, ctx) {
    if (isTableMigrationPreview(name, toolResult)) return false;
    const { send, draftWrap, approvedPlanForTurn, writeCheckpoint } = ctx;
    // Persist + emit a draft snapshot after every successful mutation of the definition.
    // A save that found a newer version rebased onto it, or stopped and ended the turn (./saveAfterCall.mts).
    let mutated = savesDraftAfter(name) ? (await saveAfterCall(turn, toolResult, ctx, persistDraft)).saved : false;
    // Data mutations (tables/rows/roles/datasets, already persisted inside the
    // tool) also announce the new data shape so the editor invalidates its
    // table/dataset/role caches live.
    if (DATA_MODEL_TOOLS.has(name)) send('data_model', dataModelEvent(draftWrap));
    // Wave 5: phase marker → progress SSE + a revert checkpoint.
    if (name === 'app_mark_phase') {
        const total = (approvedPlanForTurn && Array.isArray(approvedPlanForTurn.phases))
            ? approvedPlanForTurn.phases.length : 0;
        turn.lastPhaseIndex = /** @type {number | null} */ (toolResult.index); // as the tool answered
        send('phase', { index: toolResult.index, total, label: toolResult.label });
        if (!visualDraft(draftWrap)) await writeCheckpoint(builderPhaseSummary(toolResult.label));
    }
    // Wave 5: app_apply_template persisted BOTH sides inside installTemplate;
    // reflect the fresh state to the client.
    if (name === 'app_apply_template') {
        send('draft', await draftEvent(draftWrap));
        send('data_model', dataModelEvent(draftWrap));
        mutated = true;
        turn.builtThisTurn = true;
    }
    return mutated;
}

/**
 * app_finalize: a finalized draft, or the validation that stopped it.
 * @param {BuilderTurn} turn
 * @param {boolean} ok
 * @param {CallResult} toolResult
 * @param {BuildCtx} ctx
 * @param {unknown} summary
 */
async function reportFinalize(turn, ok, toolResult, ctx, summary) {
    const { send, draftWrap } = ctx;
    if (ok && toolResult.finalized) {
        turn.lastFinalized = true;
        turn.summary = require('./buildAnswer.mts').buildSummary(summary);
        if (!visualDraft(draftWrap)) send('draft', await draftEvent(draftWrap));
    } else if (toolResult && toolResult.validation) {
        turn.lastValidation = toolResult.validation;
        send('validation_errors', { errors: toolResult.validation.errors, warnings: toolResult.validation.warnings });
    }
}

/**
 * Rung 3 of the repeat ladder: the same call refused three times. The model
 * does not read "stop retrying" (measured); the ROUTE ends the turn. Rung 3b
 * (2026-09-13): the same TOOL refused round after round with slightly
 * different arguments never trips the identical-resend count, so refusals
 * are also counted per tool name, reset by a success of that tool.
 * @param {string} name
 * @param {boolean} ok
 * @param {CallResult} toolResult
 * @param {LoopState} ls
 */
function trackRefusals(name, ok, toolResult, ls) {
    if (toolResult && typeof toolResult === 'object' && (toolResult._repeated ?? 0) >= 3) {
        ls.repeatedStop = { name, error: String(toolResult.error || '').slice(0, 300), alreadyAdded: toolResult.alreadyAdded || null };
    }
    if (ok) {
        ls.toolRefusalStreak.delete(name);
        return;
    }
    const streak = (ls.toolRefusalStreak.get(name) || 0) + 1;
    ls.toolRefusalStreak.set(name, streak);
    if (streak >= TOOL_REFUSAL_STREAK_MAX && !ls.repeatedStop) {
        log.warn(`[AppStudioBuilder] ${name} refused ${streak} times in a row this turn — ending the turn`);
        ls.repeatedStop = { name, error: String(toolResult && toolResult.error || '').slice(0, 300), alreadyAdded: null, streak };
    }
}

/**
 * Run a call no gate refused: the image tools, the plan, or a builder tool (a held live-app save becomes a card).
 * @param {string} name
 * @param {import('../../../appStudio/builderTools').ToolArgs} args
 * @param {BuilderTurn} turn
 * @param {BuildCtx} ctx
 * @returns {Promise<CallResult>}
 */
async function dispatchCall(name, args, turn, ctx) {
    if (name === 'app_inspect_catalog' && ctx.toolNameSet.has(name)) {
        const help = readToolGuide(args, ctx.tools);
        if (help?.tool) ctx.openedTool = help.tool;
        if (help) return help;
    }
    if (name === APP_IMAGE_TOOL) return runAppImageTool(args, turn, ctx, ctx.generateAppImage);
    if (name === APP_CROP_IMAGE) return runAppImageTool(args, turn, ctx, ctx.cropAppImage);
    if (name === APP_VIEW_IMAGE) return await ctx.viewAppImage?.(args) ?? { error: 'Visual inspection is unavailable with this model.' };
    return name === 'app_set_plan' ? setPlan(args, ctx) : runBuilderCall(name, args, turn, ctx, ctx.applyCall || applyToolCall);
}

/**
 * Run one tool call of the round; returns whether the draft mutated.
 * @param {BuilderTurn} turn
 * @param {RoundToolCall} tc
 * @param {BuildCtx} ctx
 * @param {LoopState} ls
 * @returns {Promise<boolean>}
 */
async function runToolCall(turn, tc, ctx, ls) {
    const { send, draftWrap, messages } = ctx;
    turn.toolCallCount += 1;
    const name = tc.function.name;
    const read = readCallArgs(name, tc.function.arguments, draftWrap);
    const args = /** @type {import('../../../appStudio/builderTools').ToolArgs} */ (read.args);
    /** @type {CallResult} */
    let toolResult;
    if (read.early) {
        toolResult = /** @type {CallResult} */ (read.early);
        if (read.truncated) ls.escalateNextRound = true;
    } else {
        // A change held for the user's confirmation ends the turn at its card (./heldChanges.mts).
        // A builder of the app (not its owner) runs only what a builder may change (builderTurnRights.mts).
        // A team run answers its own tools and refusals first (team/agentGate.mts); a normal turn has no such gate.
        const refusal = (ctx.beforeCall ? await ctx.beforeCall(name, args) : null) || deferredRead(ctx.screenWork, name) || heldWait(turn) || workModeCall(name, args, turn, ctx)
            || (isBuilderTurn(draftWrap) ? builderTurnRefusal(name) : null) || gateConfirmable(name, args, turn, ctx)
            || prepareVisualCall(ctx, name, args, savesDraftAfter(name) && !DATA_MODEL_TOOLS.has(name), !turn.builtThisTurn);
        toolResult = refusal || await dispatchCall(name, args, turn, ctx);
        toolResult = holdProposal(name, toolResult, turn, ctx) ?? toolResult; // a checked test change waits for the user, one card per cause
    }
    addCallHints(tc, toolResult);
    const ok = !(toolResult && typeof toolResult === 'object' && toolResult.error);
    const previewIssue = name === 'app_code_render' && (toolResult?.failedStep || toolResult?.drawn === false);
    if (!isTableMigrationPreview(name, toolResult)) {
        if (ok && !previewIssue && !toolResult?.previewEmpty && !toolResult?.previewReserved && !toolResult?.previewSpent) { tickPlanFromCall(name, args, toolResult, ctx); require('./testReport.mts').noteTestRun(turn, name, toolResult); }
        noteVisualCall(turn, draftWrap, { name, args, mutating: MUTATING_TOOLS.has(name), data: DATA_MODEL_TOOLS.has(name) }, toolResult);
        if (ok && (MUTATING_TOOLS.has(name) || DATA_MODEL_TOOLS.has(name))) { turn.mutatingToolCalls += 1; turn.builtThisTurn = true; }
    }

    // Wave 5: app_propose_plan is a read tool the ROUTE finishes. Capture the bounded plan, mint a
    // planId, and END the turn after this round. The model only sees the acknowledgement, not the plan.
    if (ok && name === 'app_propose_plan' && toolResult && toolResult.plan) {
        const planId = `plan_${crypto.randomBytes(3).toString('hex')}`;
        turn.proposedPlan = { planId, plan: toolResult.plan };
        toolResult = { presented: true, planId };
    }

    // On a builder's turn the call's save runs first (a definition change saves after the call), so a
    // change it held for the owner is in the result and its step row says it waits, never "done".
    const builderSaveFirst = ok && isBuilderTurn(draftWrap);
    let mutated = builderSaveFirst ? await afterSuccessfulCall(turn, name, toolResult, ctx) : false;
    const heldForOwner = markHeldForOwner(draftWrap, toolResult);
    const personError = await require('./turnLine.mts').refusalInPersonLanguage(toolResult, ctx.locale); // a refusal by key reads in the person's language
    // `errorSaid`: the error is that sentence, written for the person; any other refusal's error is the model's English.
    const callEvent = { ...toolCallEvent(name, args, toolResult, ok, draftWrap), ...(personError ? { error: personError, errorSaid: true } : {}), ...(tc._recovered ? { recovered: tc._recoveredFrom || true } : {}) };
    send('tool_call', callEvent);
    await require('./turnLine.mts').reportPreviewBlock(turn, ctx, name, toolResult);
    recordStep(turn, callEvent); // the step row survives a reload (./turnRecord.mts)
    // app_finalize is neither a phase marker nor a template: its report follows its own snapshot.
    if (ok && !builderSaveFirst) mutated = await afterSuccessfulCall(turn, name, toolResult, ctx);
    if (!isTableMigrationPreview(name, toolResult)) trackRepair(ctx, name, args, toolResult, mutated || DATA_MODEL_TOOLS.has(name));
    // The person reads what waits for the owner in their language.
    await tellHeldForOwner(heldForOwner, { send, proseParts: ctx.proseParts, locale: ctx.locale });
    if (name === 'app_finalize') await reportFinalize(turn, ok, toolResult, ctx, args?.summary);
    if (!ok || previewIssue) ls.escalateNextRound = true;
    if (!noteDryRun(ctx.screenWork, name, ok, toolResult?.code)) trackRefusals(name, ok, toolResult, ls);
    if (ls.repeatedStop) stopVisualTurn(draftWrap, turn, ls.repeatedStop.name);

    messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: await modelToolContent(name, toolResult, ctx, ls),
    });
    return mutated;
}

/**
 * Run the round's tool calls in order; returns whether the draft mutated. Stops at a broken save or a gone client.
 * @param {BuilderTurn} turn
 * @param {RoundToolCall[]} toolCalls
 * @param {BuildCtx} ctx
 * @param {LoopState} ls
 */
async function runRoundTools(turn, toolCalls, ctx, ls) {
    let mutatedThisIter = false;
    for (const [i, tc] of toolCalls.entries()) {
        if (stopForGoneClient(turn, ctx, toolCalls.slice(i))) break;
        if (await runToolCall(turn, tc, ctx, ls)) mutatedThisIter = true;
        if (turn.persistBroken) break;
    }
    return mutatedThisIter;
}

/**
 * Hand this round's screenshots to the (vision-capable) model as a user
 * message so it can actually SEE the screen and iterate. The array-content
 * message never reaches the persisted history: sanitizeHistory keeps string
 * content only.
 * @param {BuildCtx['messages']} messages
 * @param {LoopState} ls
 */
function flushVisionImages(messages, ls) {
    if (!ls.pendingVisionImages.length) return;
    messages.push(require('./screenshotReviewNote.mts').previewMessage(ls.pendingVisionImages));
    ls.pendingVisionImages.length = 0;
}

/**
 * Validation feedback loop: after any mutation, validate the draft, surface
 * the records to the client, and feed errors back to the model as a clearly
 * framed role:'user' report (NOT role:'system': system messages get hoisted
 * or concatenated by the Claude/Gemini adapters and would invalidate the
 * prompt cache mid-turn).
 * @param {BuilderTurn} turn
 * @param {BuildCtx} ctx
 * @param {LoopState} ls
 */
function validateAfterMutation(turn, ctx, ls) {
    const { draftWrap, send, messages } = ctx;
    turn.lastValidation = validateAppDefinition(draftWrap.def, {
        dataModel: draftWrap.dataModel,
        datasets: draftWrap.datasetIds,
        datatables: draftWrap._ownerDatatables,
        layoutHygiene: true,
    });
    send('validation_errors', { errors: turn.lastValidation.errors, warnings: turn.lastValidation.warnings });
    if (/** @type {unknown[]} */ (turn.lastValidation.errors).length) { // the validator always lists its errors
        messages.push({ role: 'user', content: renderValidationNote(turn.lastValidation) });
        ls.escalateNextRound = true;
    }
}

module.exports = { TOOL_REFUSAL_STREAK_MAX, runRoundTools, flushVisionImages, validateAfterMutation };
