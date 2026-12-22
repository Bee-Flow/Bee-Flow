// @typecheck strict
/**
 * App Studio Builder — how a turn ends.
 *
 * Four things happen after the build loop, in this order: a proposed plan is
 * persisted and handed to the client for approval; the auto-finalize net
 * decides whether a draft the model never finalized is saved anyway, handed a
 * continuation token, or reported as out of budget; the session snapshot is
 * written so a refresh rehydrates the same conversation; and the turn is
 * classified for the usage row.
 *
 * `turn` is the loop's live state object (see ./buildLoop.js) — these
 * functions read what the loop recorded, and the net writes its own verdict
 * back onto it.
 */

const crypto = require('crypto');
const studioAppStore = require('../../../stores/studioAppStore');
const { validateAppDefinition } = require('../../../appStudio/validate');
const { applyToolCall, persistDraft } = require('../../../appStudio/builderTools');
const { briefForSnapshot } = require('../../../appStudio/builderTools/appNaming');
const { summariseApp } = require('../../../appStudio/builderPrompt');
const { HISTORY_EVICT_BLOCK } = require('./turnMessages');
const { draftEvent } = require('./draftEvent.mts');
const { bestEffort } = require('../../../utils/bestEffort');
const { renderTestReport, unresolvedTests } = require('./testReport.mts');
const { assistantEntry } = require('./turnRecord.mts');
const { sendTurnLine } = require('./turnLine.mts');
const { isBuilderTurn } = require('../../../appStudio/builderTools/builderTurnRights.mts');
const { reportHeldForOwner } = require('./builderSaves.mts');
const { allowsBuild } = require('./workMode.mts');

/**
 * The loop's live state object (built in ./chatStream.js, written by ./buildLoop.js).
 * @typedef {{
 *   iter: number,
 *   lastFinalized: boolean,
 *   answer?: string,
 *   summary?: string,
 *   draftResult?: import('./turnLine.mts').TurnLine,
 *   toolCallCount: number,
 *   mutatingToolCalls: number,
 *   validationErrorCount: number,
 *   modelEndedTurn: boolean,
 *   testRepairRequested?: boolean,
 *   builtThisTurn: boolean,
 *   proposedPlan: { planId?: string, plan?: unknown }|null,
 *   reviewQuestions: Array<{ id: string, prompt: string, options: string[], header?: string }>|null,
 *   heldChange: import('./heldChanges.mts').HeldChange|null,
 *   contextWindow?: import('./turnRecord.mts').TurnMeasurements['contextWindow'],
 *   modelUsage?: import('./studioUsage.mts').ModelUsage,
 *   canCorrect?: true,
 *   previewNotice?: 'limit' | 'unavailable' | 'reserved',
 *   repeatedRefusal?: 'placement' | 'tests' | 'other',
 *   buildFailure?: import('./buildRepair.mts').BuildFailure,
 *   testRun?: import('./testReport.mts').TurnTestRun|null,
 *   lastPhaseIndex: number|null,
 *   lastValidation: { ok?: boolean, errors?: unknown[], warnings?: unknown[] }|null,
 *   persistBroken: boolean,
 *   clientGone: boolean,
 *   steps?: import('./turnRecord.mts').SavedStep[],
 *   receipt?: import('./turnReceipt.mts').TurnReceipt|null,
 * }} BuilderTurn
 * @typedef {import('../../../appStudio/builderTools').BuilderDraft & { _todos?: unknown[], _designBrief?: string|null }} TurnDraft
 * @typedef {{ phases?: Array<{ label?: string|null }> }} ApprovedPlan
 * @typedef {{ token: string, nextPhase: { index: number, label: string|null } }} Continuation
 */

/**
 * A plan proposed this turn: persist it, hand it over, and wait.
 * @param {BuilderTurn} turn
 * @param {{ draftWrap: TurnDraft, send: import('../builderShared').BuilderSend }} opts
 */
async function handleProposedPlan(turn, { draftWrap, send }) {
    // ── Wave 5: a proposed plan ends the turn awaiting approval. Persist
    //    it (pendingPlan) so a refresh mid-review rehydrates the PlanCard —
    //    which needs an app row, so create one for a still-fresh draft. ──
    let awaitingPlan = false;
    // An open question card needs an app row too: its snapshot is what the
    // next turn (and a reload) reads the questions from.
    if ((turn.proposedPlan || turn.reviewQuestions || turn.heldChange) && !draftWrap.appId) {
        try { await persistDraft(draftWrap); } catch (err) { bestEffort('usecases/ai/appStudioBuilder/turnClosing:handleProposedPlan', err); /* no persistence this turn */ }
    }
    if (turn.proposedPlan) {
        send('plan', turn.proposedPlan);
        awaitingPlan = true;
    }
    return awaitingPlan;
}

/**
 * The auto-finalize net — see the note inside for the two exits it runs on.
 * @param {BuilderTurn} turn
 * @param {{ draftWrap: TurnDraft, iterationBudget: number, approvedPlanForTurn: ApprovedPlan|null, send: import('../builderShared').BuilderSend, sendError: (code: string, userMessage: string) => void, workMode?: string|null, locale?: string|null, proseParts?: string[], failed?: boolean, compactAnswer?: boolean }} opts
 * @returns {Promise<{ continuation: Continuation|null, budgetExhausted: boolean }>}
 */
async function runAutoFinalizeNet(turn, opts) {
    const { draftWrap, iterationBudget, approvedPlanForTurn, send, sendError, workMode = null, locale = null, proseParts } = opts;
    const { discardVisualTurn, finishVisualTurn } = require('./visualTurn.mts');
    // Neither a staged edit nor exhausting the round budget can replace approval.
    if (!allowsBuild(workMode, !!approvedPlanForTurn)) {
        discardVisualTurn(turn, draftWrap);
        return { continuation: null, budgetExhausted: false };
    }
    if (await finishVisualTurn(turn, opts)) return { continuation: null, budgetExhausted: false };
    // The auto-finalize net. It runs on exactly two exits:
    //  • the BUDGET ran out (iter reached iterationBudget) — the original
    //    net: a small model that produced a valid app and never got to
    //    app_finalize should not have its work abandoned. Two cases there:
    //    MID-PLAN (an approved plan still in flight) + the draft validates
    //    → do NOT finalize a half-built plan; hand back a continuation
    //    token so the client resumes the next phase on the SAME tier.
    //    Otherwise + the draft validates → finalize it.
    //  • the MODEL closed the turn on a final message after building
    //    something this turn (the same hole the automation builder's net had:
    //    "I have built the app!" with no app_finalize left the playbook
    //    phase running, the handoff card asking a question, and the
    //    presenter pressing Mark as done live). Built is the condition:
    //    finalizing a prose-only reply would flip a phase to done — and
    //    save a new version — on a turn that changed nothing.
    // Never after a stop or a failure — the repeat ladder's rung 3, a
    // truncated or empty reply, a provider error, a closed tab: the draft
    // is one the model could not finish, the user has just read a sentence
    // saying so, and "the app validates — saved" would contradict it (the
    // automation builder's `!stopReason`, for the same reason). Never mid-plan
    // on a prose exit either: a half-built plan is not finalized, and the
    // continuation wording belongs to the budget case.
    // The gate is app_dry_run's STATIC pass: the same data-aware
    // validateAppDefinition an auto-finalize must clear; the DATA pass is
    // skipped — 0-rows would only warn anyway.
    /** @type {{ token: string; nextPhase: { index: number; label: string | null; }; } | null} */
    let continuation = null;
    let budgetExhausted = false;
    const budgetOut = turn.iter >= iterationBudget;
    const builtAndEnded = turn.modelEndedTurn && turn.builtThisTurn && !approvedPlanForTurn;
    const netAllowed = !turn.reviewQuestions && !turn.heldChange;
    const pending = unresolvedTests(turn);
    if (pending && netAllowed && !approvedPlanForTurn && !turn.proposedPlan && !turn.persistBroken && !turn.lastFinalized) {
        if (budgetOut) await sendTurnLine(send, proseParts, locale, pending);
        return { continuation: null, budgetExhausted: budgetOut };
    }
    if (netAllowed && !turn.lastFinalized && !turn.persistBroken && !turn.proposedPlan && draftWrap.appId && (budgetOut || builtAndEnded)) {
        const finalCheck = validateAppDefinition(draftWrap.def, {
            dataModel: draftWrap.dataModel,
            datasets: draftWrap.datasetIds,
            datatables: draftWrap._ownerDatatables,
        });
        if (approvedPlanForTurn && finalCheck.ok) {
            const token = `cont_${crypto.randomBytes(6).toString('hex')}`;
            const phases = Array.isArray(approvedPlanForTurn.phases) ? approvedPlanForTurn.phases : [];
            const nextIdx = turn.lastPhaseIndex === null ? 0 : turn.lastPhaseIndex + 1;
            const nextPhase = nextIdx < phases.length
                ? { index: nextIdx, label: phases[nextIdx].label ?? null }
                : { index: nextIdx, label: null };
            continuation = { token, nextPhase };
            // In the person's language, and kept in the saved reply (./turnLine.mts).
            await sendTurnLine(send, proseParts, locale, { key: 'studio_builder_lines.phase_pause' });
        } else if (finalCheck.ok) {
            const finalized = await applyToolCall('app_finalize', {}, draftWrap);
            // A builder's finalize saves as that builder: what it held for the owner is said too (./builderSaves.mts).
            await reportHeldForOwner(draftWrap, finalized, { send, proseParts, locale });
            if (finalized && finalized.finalized) {
                turn.lastFinalized = true;
                send('draft', await draftEvent(draftWrap));
                // Say WHY, truthfully: on a turn the model closed itself
                // nothing ran out, so the budget wording would be a lie
                // printed right under the model's own closing sentence.
                if (!opts.compactAnswer) await sendTurnLine(send, proseParts, locale, { key: budgetOut ? 'studio_builder_lines.saved_budget' : 'studio_builder_lines.saved' });
            }
        } else if (budgetOut) {
            // Budget exhausted, the draft still has validation errors, and
            // there's no approved plan to continue — surface it cleanly
            // (Wave 6c taxonomy) rather than ending on a silent unfinalized
            // done. The draft is persisted, so the user can just send again.
            budgetExhausted = true;
            sendError('budget_exhausted', 'I ran out of build turns and the app still has issues to fix — send another message and I\'ll keep going.');
        }
        // The model closed the turn on a draft that does not validate: the
        // validation report already streamed after the last mutation, and
        // the turn ends unfinalized — as it always did.
    }
    return { continuation, budgetExhausted };
}

/**
 * The session snapshot the client rehydrates from. Non-fatal by design.
 * @param {BuilderTurn} turn
 * @param {{
 *   draftWrap: TurnDraft, userId: string, history: Array<{ role: string, content: string, toolCalls?: unknown[], changes?: unknown }>,
 *   inboundImages: unknown[], effectiveMessage: string, proseParts: string[], resolvedTier: string,
 *   approvedPlanForTurn: ApprovedPlan|null, isApproval: boolean,
 *   priorSnapshot?: { pendingPlan?: unknown, questionsMeta?: unknown }|null, continuation: Continuation|null,
 *   start?: { startJson: string }|null,
 * }} opts
 */
async function persistTurnSnapshot(turn, {
    draftWrap, userId, history, inboundImages, effectiveMessage, proseParts,
    resolvedTier, approvedPlanForTurn, isApproval, priorSnapshot, continuation, start = null,
}) {
    // Session snapshot for rehydration (the owner's on the app, a builder's
    // their own; store trims >64KB but never the pinned plan-first keys).
    // approvedPlan/pendingPlan/continueToken are cleared once the build
    // finalizes ("until phases complete"). `history` is the saved conversation
    // as kept (./turnLoop.js keptHistory), step rows of every turn included.
    // Images never enter the snapshot (they'd blow the 64KB trim) — but leave
    // a one-line trace so a later turn knows a picture was shown.
    if (draftWrap.appId) {
        try {
            const conversationTail = [
                ...history,
                { role: 'user', content: inboundImages.length
                    ? `${String(effectiveMessage)}\n(the user attached ${inboundImages.length} image${inboundImages.length === 1 ? '' : 's'} on this turn)`
                    : String(effectiveMessage) },
                // The reply with its step rows and what it changed, so a reload shows them (./turnRecord.mts).
                ...[assistantEntry(proseParts, turn, start, draftWrap.def)].filter((e) => e !== null),
            ];
            /** @type {{ sessionId: string | null | undefined, appId: string, messages: Array<{ role: string, content: string, toolCalls?: unknown[], changes?: unknown }>, lastValidation: unknown, summary: string, updatedAt: string, lastTier: string, todos?: unknown, brief?: string, designBrief?: string, approvedPlan?: unknown, pendingPlan?: unknown, continueToken?: string, reviewQuestions?: unknown, questionsMeta?: unknown, heldChange?: unknown, testReport?: string, buildFailure?: import('./buildRepair.mts').BuildFailure }} */
            const snapshotBody = {
                sessionId: draftWrap.builderSessionId,
                appId: draftWrap.appId,
                messages: conversationTail,
                lastValidation: turn.lastValidation || null,
                summary: summariseApp(draftWrap.def, { dataModel: draftWrap.dataModel, datasets: draftWrap.datasetIds }),
                updatedAt: new Date().toISOString(),
                lastTier: resolvedTier,
                ...(Array.isArray(draftWrap._todos) && draftWrap._todos.length ? { todos: draftWrap._todos } : {}),
                brief: briefForSnapshot(draftWrap._turnMessage), // survives the HEAD trim of `messages`; undefined = no key
            };
            if (!turn.lastFinalized) {
                // Keep the pending plan around (proposed this turn, or still
                // under review from a prior turn) until it is approved. A
                // previous plan's approval cannot carry over to a new card.
                const pendingPlan = turn.proposedPlan
                    || (isApproval ? null : priorSnapshot?.pendingPlan)
                    || null;
                if (pendingPlan) snapshotBody.pendingPlan = pendingPlan;
                else if (approvedPlanForTurn) snapshotBody.approvedPlan = approvedPlanForTurn;
                if (continuation) snapshotBody.continueToken = continuation.token;
                // The design brief of this build (./designBrief.mts): written once, read again every turn.
                if (draftWrap._designBrief) snapshotBody.designBrief = draftWrap._designBrief;
            }
            // Work modes: the open question card, and the mark that this plan
            // has had its one question round. The mark lasts until a plan is
            // proposed, approved or finalized (a new plan cycle).
            if (turn.reviewQuestions) {
                snapshotBody.reviewQuestions = turn.reviewQuestions;
                snapshotBody.questionsMeta = { round: 1 };
            } else if (!turn.proposedPlan && !isApproval && !turn.lastFinalized && priorSnapshot?.questionsMeta) {
                snapshotBody.questionsMeta = priorSnapshot.questionsMeta;
            }
            // A change held for the user's confirmation: the next turn applies it on their "apply" (./heldChanges.mts).
            if (turn.heldChange) snapshotBody.heldChange = turn.heldChange;
            // The [TEST REPORT] of this turn: the next turn reads it as a machine note (./testReport.mts).
            const testReport = renderTestReport(turn);
            if (testReport) snapshotBody.testReport = testReport;
            if (turn.canCorrect && turn.buildFailure) snapshotBody.buildFailure = turn.buildFailure;
            // Uncapped here; the store evicts from the HEAD in whole
            // blocks when the snapshot is over size, so the prefix the
            // model saw survives between evictions (the automation builder's
            // builderSessions pattern).
            if (isBuilderTurn(draftWrap)) await studioAppStore.setBuilderSessionOf(draftWrap.appId, userId, snapshotBody, { trimBlock: HISTORY_EVICT_BLOCK });
            else await studioAppStore.setBuilderSession(draftWrap.appId, userId, snapshotBody, { trimBlock: HISTORY_EVICT_BLOCK });
        } catch (err) { bestEffort('usecases/ai/appStudioBuilder/turnClosing:persistTurnSnapshot', err); /* non-fatal */ }
    }
}

/**
 * How the turn ended, for the usage row's stop_reason → OpenObserve.
 * @param {BuilderTurn} turn
 * @param {{ awaitingPlan: boolean, continuation: Continuation|null, budgetExhausted: boolean }} opts
 */
function classifyTurnOutcome(turn, { awaitingPlan, continuation, budgetExhausted }) {
    return turn.lastFinalized ? 'finalized'
        : awaitingPlan ? 'awaiting_plan'
            : turn.reviewQuestions ? 'awaiting_questions'
                : turn.heldChange ? 'awaiting_confirmation'
                : continuation ? 'continuation'
                : turn.persistBroken ? 'save_conflict'
                    : budgetExhausted ? 'budget_exhausted'
                        : turn.clientGone ? 'client_disconnected'
                            : 'incomplete';
}

module.exports = { handleProposedPlan, runAutoFinalizeNet, persistTurnSnapshot, classifyTurnOutcome };
