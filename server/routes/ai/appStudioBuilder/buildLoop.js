// @typecheck strict
/**
 * App Studio Builder — the build loop: one turn's rounds with the model.
 *
 * Each round sends the conversation, streams the answer back over SSE
 * (thinking, prose, the card being typed), runs whatever tools the model
 * asked for, persists + validates after every mutation, and feeds the result
 * back as the next round's input. It ends when the model closes the turn, a
 * plan is proposed, the draft finalizes, the budget runs out, or one of the
 * ladders below gives up.
 *
 * THE LADDERS (each measured, each ends the turn with a taxonomy code rather
 * than a silent `done`):
 *   • truncation — a round that hit max_tokens without a tool call; one retry.
 *   • unparseable arguments — the adapter could not hand the call up, so the
 *     round looks empty; the model is asked for THAT call again, twice at most.
 *   • empty reply — neither a tool call nor a word, typically a call written
 *     as text that core/llm/leakedToolCalls could not recover; one nudge.
 *   • repeat rung 3 / 3b — the same change refused three times, or one tool
 *     refused TOOL_REFUSAL_STREAK_MAX times in a row.
 *
 * `turn` is the state the route reads back afterwards (and the outer catch
 * logs a blown-up turn from): an object rather than a set of let-bindings,
 * precisely because it has to survive this function throwing.
 */

const { effortForIteration } = require('../../../appStudio/builderModelProfiles');
const { emptyUsageTotals } = require('../../../usecases/ai/appStudioBuilder/turnLoop');
const {
    MAX_TOKENS_PER_ROUND, requestRound, recoverWrittenCalls, accountRound, thinkingToReplay, settleToolLessRound, assistantToolMessage,
} = require('../../../usecases/ai/appStudioBuilder/buildRound');
const {
    TOOL_REFUSAL_STREAK_MAX, runRoundTools, flushVisionImages, validateAfterMutation,
} = require('../../../usecases/ai/appStudioBuilder/buildTools');
const { appendImageReviews } = require('../../../core/media/imageReview.mts');
const { sendTurnLine, repeatedStopLine } = require('../../../usecases/ai/appStudioBuilder/turnLine.mts');
const { startComponentReview, componentReviewNote } = require('../../../usecases/ai/appStudioBuilder/componentReview.mts');
const { noteTestRun } = require('../../../usecases/ai/appStudioBuilder/testReport.mts');
const { repairCheck, finishRepair } = require('../../../usecases/ai/appStudioBuilder/testRepair.mts');
const { exhaustedCheck } = require('../../../usecases/ai/appStudioBuilder/previewFeedback.mts');
const { recheckChangedPreviews, structureRepairNote, visualRepairNote } = require('../../../appStudio/builderTools/visualPreview.mts');
const { buildRepairNote } = require('../../../usecases/ai/appStudioBuilder/buildRepair.mts');
const { overDataBudget } = require('../../../appStudio/dataPack/dataTurnBudget.mts');
const log = require('../../../telemetry/log');

/**
 * The state that begins and ends inside one turn's loop. The state the
 * ROUTE reads back (lastFinalized, lastValidation, persistBroken,
 * modelEndedTurn, builtThisTurn, proposedPlan, lastPhaseIndex, the counters
 * and iter) lives on `turn`, and usageTotals/proseParts are the caller's
 * (Wave 6c), so the route's outer catch can still log a turn that blew up.
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx['profile']} profile
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx['tier']} tier
 * @returns {import('../../../usecases/ai/appStudioBuilder/buildRound').LoopState}
 */
function freshLoopState(profile, tier) {
    return {
        escalateNextRound: false, // a repair signal for the log only: effort is fixed per turn
        truncationRetries: 0,
        // The cap the rounds send, set on the first round from the tier and raised once after a cut-off round.
        roundMaxTokens: 0,
        truncationRaises: 0,
        emptyReplyRetries: 0,     // a round with neither a tool call nor text: one nudge, then a plain message
        invalidArgsRetries: 0,
        repeatedStop: null,       // rung 3 of the repeat ladder: ends the turn
        // Rung 3b: consecutive refusals per tool name (see buildTools.js).
        toolRefusalStreak: new Map(),
        roundTotals: emptyUsageTotals(),
        // ONE effort for the whole turn, the tier's own setting first: a Fast
        // tier set to 'None' really sends none (Gemma thinking off), and the
        // chat template's tail stays byte-stable across the rounds of a turn.
        // The per-round escalation this replaced re-rendered that tail and
        // could switch thinking ON mid-build after a single rejected call.
        turnEffort: effortForIteration(0, false, profile, tier.reasoningEffort),
        // Screenshots captured this round, queued for a vision-capable model as
        // a user image message after the round's tool results: tool-result
        // content must stay a string for OpenAI/Mistral (webpageChat.js's pattern).
        pendingVisionImages: [],
    };
}

/** What a data turn's model is told once its budget is spent (never saved: the turn's own messages are not kept). */
const DATA_BUDGET_NOTE = '[DATA BUDGET — machine-generated] This turn has used its budget: call no more tools. Answer now, in two or three sentences, with what you found and what waits for the user.';

/**
 * A turn in the Data area stops at its budget (appStudio/dataPack/dataTurnBudget.mts): the first
 * time, the model is told to answer with what it has; when it calls tools again, the turn ends with
 * a line in the person's language. True: end the turn now.
 * @param {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} turn
 * @param {number} iter
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx} ctx
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').LoopState} ls
 */
async function stopAtDataBudget(turn, iter, ctx, ls) {
    if (!ctx.dataView || !overDataBudget({ iter, messages: ctx.messages, tools: ctx.tools, toolCalls: turn.toolCallCount })) return false;
    if (ls.dataBudgetSaid) {
        await sendTurnLine(ctx.send, ctx.proseParts, ctx.locale, { key: 'studio_builder_lines.data_budget' });
        return true;
    }
    ctx.messages.push({ role: 'user', content: DATA_BUDGET_NOTE });
    ls.dataBudgetSaid = true;
    return false;
}

/**
 * One round; returns 'next' to run another, or 'end' to end the turn.
 * @param {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} turn
 * @param {number} iter
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx} ctx
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').LoopState} ls
 * @returns {Promise<'next'|'end'>}
 */
async function runRound(turn, iter, ctx, ls) {
    if (ls.escalateNextRound) log.info(`[AppStudioBuilder] round ${iter} follows a rejected call`);
    ls.escalateNextRound = false;

    const response = await requestRound(iter, ctx, ls);
    if (!response) return 'end';
    const recoveredRound = recoverWrittenCalls(response, iter, ctx.toolNameSet);
    turn.contextWindow = ls.contextWindow;
    turn.modelUsage = accountRound(response, iter, ctx, ls) ?? turn.modelUsage;
    const thinkingForReplay = thinkingToReplay(ctx.adapter, response);

    if (!response.toolCalls || !response.toolCalls.length) {
        const settled = settleToolLessRound(response, recoveredRound, thinkingForReplay, iter, ctx, ls);
        if (settled === 'retry') return 'next';
        if (settled === 'done' && await requestReview(turn, ctx, ls, { content: response.content || '', thinking: thinkingForReplay })) return 'next';
        if (settled === 'done') {
            turn.modelEndedTurn = true;
            if (ctx.compactAnswer) turn.answer = response.content ?? undefined;
        }
        return 'end';
    }

    ctx.messages.push(assistantToolMessage(response, thinkingForReplay));
    const mutatedThisIter = await runRoundTools(turn, response.toolCalls, ctx, ls);
    return afterTools(turn, ctx, ls, mutatedThisIter);
}

/**
 * @param {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} turn
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx} ctx
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').LoopState} ls
 * @param {boolean} mutatedThisIter
 * @returns {Promise<'next'|'end'>}
 */
async function afterTools(turn, ctx, ls, mutatedThisIter) {
    if (turn.persistBroken) return 'end';
    // A question card is out: the refusals of calls made after it in the
    // same round are expected, not a stuck model, so they never print the
    // repeated-refusal message next to the card.
    if (turn.reviewQuestions || turn.heldChange) return 'end';
    if (ls.repeatedStop) {
        // A team's private loop does not stream its explanation to the
        // person. Carry only the category, never arguments or raw errors.
        turn.repeatedRefusal = ['app_add_components', 'app_code_screen'].includes(ls.repeatedStop.name) ? 'placement'
            : ['app_upsert_test', 'app_save_test'].includes(ls.repeatedStop.name) ? 'tests' : 'other';
        // In the person's language, and kept in the saved reply (turnLine.mts).
        await sendTurnLine(ctx.send, ctx.proseParts, ctx.locale, repeatedStopLine(ls.repeatedStop));
        return 'end';
    }
    if (exhaustedCheck(ctx.draftWrap)) return 'end';
    flushVisionImages(ctx.messages, ls);
    // Wave 5: a plan was proposed: end the turn and let the route emit the
    // plan + await approval (no validation feedback on a plan turn).
    if (turn.proposedPlan) return 'end';
    if (mutatedThisIter) validateAfterMutation(turn, ctx, ls);
    const reviewPending = appendImageReviews(ctx.messages, ctx.imageReviews);
    if (turn.lastFinalized && !reviewPending && await requestReview(turn, ctx, ls)) return 'next';
    return turn.lastFinalized && !reviewPending ? 'end' : 'next';
}

/** @param {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} turn */
function reviewStopped(turn) {
    return turn.heldChange || turn.persistBroken || turn.clientGone;
}

/**
 * @param {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} turn
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx} ctx
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').LoopState} ls
 * @param {{content: string, thinking: ReturnType<typeof thinkingToReplay>}} [reply]
 */
async function requestReview(turn, ctx, ls, reply) {
    if (reviewStopped(turn)) return false;
    if (ctx.toolNameSet.has('app_code_render')) await recheckChangedPreviews(ctx.draftWrap);
    if (turn.iter + 1 >= ctx.iterationBudget || exhaustedCheck(ctx.draftWrap)) return false;
    const repair = structureRepairNote(ctx.draftWrap) || buildRepairNote(ctx.draftWrap);
    if (!turn.builtThisTurn && !repair) return false;
    const review = repair ? null : componentReviewNote(ls.componentReview, ctx.draftWrap.def, turn.testRun);
    const checks = repair ? null : await visualRepairNote(ctx.draftWrap, result => noteTestRun(turn, 'app_run_tests', result));
    const note = repair || [review, checks].filter(Boolean).join('\n');
    if (!note) return false;
    if (reply) ctx.messages.push({ role: 'assistant', content: reply.content, ...(reply.thinking.length ? { thinking: reply.thinking } : {}) });
    ctx.messages.push({ role: 'user', content: note });
    turn.lastFinalized = false;
    return true;
}

/**
 * @param {import('../../../usecases/ai/appStudioBuilder/turnClosing').BuilderTurn} turn
 * @param {import('../../../usecases/ai/appStudioBuilder/buildRound').BuildCtx} ctx
 */
async function runBuildLoop(turn, ctx) {
    const { res, iterationBudget, profile, tier } = ctx;
    const ls = freshLoopState(profile, tier);
    if (ctx.workMode?.mode !== 'discuss' && !ctx.dataView && !ctx.beforeCall && ctx.toolNameSet.has('app_code_component') && ctx.toolNameSet.has('app_bind_action')) {
        ls.componentReview = startComponentReview(ctx.draftWrap.def);
    }
    for (turn.iter = 0; turn.iter < iterationBudget; turn.iter++) {
        // Read-only alias for this round: only the loop header advances it.
        const iter = turn.iter;
        if (turn.clientGone || res.writableEnded) {
            log.info('[appStudioBuilder/stream] client disconnected — aborting build loop');
            break;
        }
        if (await stopAtDataBudget(turn, iter, ctx, ls)) break;
        if (await runRound(turn, iter, ctx, ls) === 'end') break;
    }
    const check = repairCheck(turn, ctx);
    if (check) await runRoundTools(turn, [check], ctx, ls);
    finishRepair(turn, ctx);
}

module.exports = { runBuildLoop, MAX_TOKENS_PER_ROUND, TOOL_REFUSAL_STREAK_MAX };
