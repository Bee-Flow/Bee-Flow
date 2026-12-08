// @typecheck strict
/**
 * Automation Builder — a round that ended without a tool call: a truncated
 * reply, unparseable arguments, a blank reply, prose on an empty draft, a
 * plan turn without a plan, an approved build with open steps. Each gets at
 * most one nudge (or its own bound); anything else is the model's final
 * message. Moved verbatim from ./chatStream.js; answers 'continue' (another
 * round) or 'break' (the turn's rounds are over).
 */

const log = require('../../../telemetry/log');
const { isTruncatedStop, truncationRetryMessages, emptyReplyRetryMessages, isBlankReply } = require('./chatTurnLoop');
const { raiseAfterTruncation } = require('../../../core/llm/outputBudget.mts');
const { isBlankDraft } = require('./workMode');
const { briefGaps, briefText } = require('./briefGaps.mts');

// A reply that ends by asking the user something waits for the user: a
// question mark at the end, after closing quotes, brackets or emphasis.
const ENDS_IN_QUESTION = /[?\uFF1F][\s"'`*_)\]\u201D\u2019]*$/u;

/**
 * Does this reply end in a question to the user? Such a reply is never pinned
 * to a tool call or pushed on: the user answers it next.
 * @param {unknown} content
 */
function endsInQuestion(content) {
    return typeof content === 'string' && ENDS_IN_QUESTION.test(content.trim());
}

// Repair rounds spent on unparseable tool arguments. Bounded: a model
// that cannot write valid JSON twice will not manage it on the tenth
// try, and each attempt costs a full round on a single-slot box.
const INVALID_ARGS_MAX_RETRIES = 2;

/**
 * @param {import('../../../routes/ai/automationBuilder/turnSetup').BuilderTurn} turn
 * @param {import('../../../routes/ai/automationBuilder/buildLoop').BuildLoopState} loop
 * @param {{
 *   iter: number,
 *   response: Awaited<ReturnType<typeof import('./modelStream').streamWithRetry>>,
 *   thinkingForReplay: Parameters<typeof truncationRetryMessages>[1],
 * }} roundState
 * @returns {'continue'|'break'}
 */
function afterTruncatedRound(turn, loop, { iter, response, thinkingForReplay }) {
    // No tool calls, cut off at max_tokens before getting to one: on a
    // thinking model reasoning that never converged (four such rounds in one
    // evening on the demo box, 8192 tokens of <think> each). It looks like a
    // final message without the stop reason; with it, first re-run the same
    // round with the cap doubled (the model may only have needed room), then
    // retry ONCE — same effort level — with a note telling the model to answer
    // with the tool call directly, instead of ending the turn in silence, and
    // tell the user plainly if that fails too.
    if (raiseAfterTruncation(loop, turn.modelId)) {
        log.warn(`[AutomationBuilder] round ${iter} hit max_tokens with no tool call (stop=${response.finishReason}); re-running with ${loop.roundMaxTokens} tokens`);
        return 'continue';
    }
    if (loop.truncationRetries < 1) {
        loop.truncationRetries++;
        turn.messages.push(...truncationRetryMessages(response.content, thinkingForReplay));
        log.warn(`[AutomationBuilder] round ${iter} hit max_tokens with no tool call (stop=${response.finishReason}); retrying once with a direct-answer note`);
        return 'continue';
    }
    turn.send('error', { error: 'The model ran out of room while reasoning and never got to building. Switch the builder to a tier with thinking off, or shorten the request.', transient: false });
    return 'break';
}

/**
 * The round after one without a tool call: the truncation ladder, a resend of
 * unparseable arguments, the empty-reply nudge, or the end of the turn.
 * @param {import('../../../routes/ai/automationBuilder/turnSetup').BuilderTurn} turn
 * @param {import('../../../routes/ai/automationBuilder/buildLoop').BuildLoopState} loop
 * @param {Parameters<typeof afterTruncatedRound>[2] & { recoveredRound: ReturnType<typeof import('../../../core/llm/leakedToolCalls').recoverLeakedToolCalls>|null }} roundState
 * @returns {'continue'|'break'}
 */
function afterToolLessRound(turn, loop, { iter, response, thinkingForReplay, recoveredRound }) {
    const { send, messages, draftWrap, turnMode, approvedPlan, answerTurn, profile, questionsClosed } = turn;
    if (isTruncatedStop(response.finishReason)) return afterTruncatedRound(turn, loop, { iter, response, thinkingForReplay });
    // A call the model DID make but wrote with broken JSON arguments.
    // The adapter cannot hand it up (base.js: echoing a half-written
    // call back is a 400 or a spin loop), so the round arrives looking
    // empty. Naming the tool and asking for that one call again is a
    // repair the model can actually perform — the blank-reply nudge
    // below is not, because it does not know what went wrong.
    if (!response.toolCalls && Array.isArray(response.invalidToolCalls) && response.invalidToolCalls.length
        && loop.invalidArgsRetries < INVALID_ARGS_MAX_RETRIES) {
        loop.invalidArgsRetries++;
        const names = response.invalidToolCalls.map(c => c.name).filter(Boolean);
        const label = names.length ? names.join(', ') : 'a tool';
        log.warn(`[AutomationBuilder] round ${iter}: ${response.invalidToolCalls.length} call(s) had unparseable arguments (${label}) — asking for a resend`);
        messages.push({
            role: 'user',
            content: `[Instructions from the system — not written by the user]\nYour arguments for ${label} were not valid JSON, so the call could not be run. Send just THAT call again, with complete, valid JSON arguments and nothing else. Keep it small: if the call was long, split it into two smaller calls.`,
        });
        return 'continue';
    }
    // Neither a tool call nor a word for the user is not "done" either:
    // it is the round above with a call the server could NOT parse (an
    // unknown name, broken arguments), or a model that simply stopped.
    // Nudge once, naming what was seen; the second time tell the user
    // plainly instead of ending on a silent `done`.
    const emptyReply = isBlankReply(response.content);
    const rejectedLeaks = recoveredRound ? recoveredRound.rejected : [];
    // The plan nudge on a turn where the user only asked something: the
    // answer was already given, an empty reply to the nudge is the model
    // agreeing. It is not "stopped twice".
    if (emptyReply && loop.planGuardUsed && !answerTurn && !turn.planWritten && !rejectedLeaks.length) return 'break';
    if (emptyReply || rejectedLeaks.length) {
        if (loop.emptyReplyRetries < 1) {
            loop.emptyReplyRetries++;
            log.warn(`[AutomationBuilder] round ${iter} produced no tool call and no text${rejectedLeaks.length ? ` (${rejectedLeaks.length} call(s) written as text could not be recovered: ${rejectedLeaks.map(r => `${r.name || '?'}:${r.reason}`).join(', ')})` : ''} — nudging once`);
            messages.push(...emptyReplyRetryMessages(response.content, thinkingForReplay, rejectedLeaks));
            return 'continue';
        }
        send('error', { error: 'The model stopped twice without calling a tool or saying anything — it wrote its next step as text instead of a call. Your draft is saved; send the message again, or switch the builder to another tier.', transient: false });
        return 'break';
    }
    // A reply that asks the user something is the end of the turn: the user
    // answers it. Pinning it to a tool call made the model build on a guess
    // instead (the assistant asks first). After the user's answers in Plan
    // first the plan is due, so there the guard below still applies.
    const asksUser = endsInQuestion(response.content) && !answerTurn;
    if (asksUser || turn.reviewQuestions) return 'break';
    // Prose while the draft is still empty is not "done" — it is the
    // model talking about the build instead of doing it. Pin the next
    // round to a tool call once; if it talks again, let it through so a
    // genuine question or refusal can still reach the user.
    const draftHasSteps = Array.isArray(draftWrap?.def?.steps) && draftWrap.def.steps.length > 0;
    if (turnMode !== 'discuss' && turnMode !== 'plan' && !loop.prosePinUsed && profile.forceFirstToolCall && !draftHasSteps) {
        loop.prosePinUsed = true;
        loop.repinToolChoice = true;
        log.warn(`[AutomationBuilder] round ${iter} answered in prose with an empty draft — pinning one round to a tool call`);
        messages.push({ role: 'assistant', content: response.content });
        messages.push({
            role: 'user',
            content: '[Instructions from the system — not written by the user]\nNothing has been built yet. Make the next change by CALLING A TOOL now — do not describe it.',
        });
        return 'continue';
    }
    // A plan turn ends in a plan or in questions, never in prose about
    // a plan (RC3: the user was left with nothing to approve). One nudge
    // with the tool list unchanged, so the prompt cache holds. A forced
    // tool choice only where it is safe: after the user's answers, on a
    // model without extended thinking (forceFirstToolCall).
    if (turnMode === 'plan' && !turn.planWritten && !loop.planGuardUsed) {
        loop.planGuardUsed = true;
        loop.repinToolChoice = answerTurn && !!profile.forceFirstToolCall;
        log.warn(`[AutomationBuilder] round ${iter} ended a plan turn in prose without a plan — nudging once${answerTurn ? ' (answer turn)' : ''}`);
        messages.push({ role: 'assistant', content: response.content });
        // A new automation from a brief that leaves out where the data comes
        // from, where it goes or who is involved: the questions come first.
        const askFirst = !answerTurn && !questionsClosed && isBlankDraft(draftWrap?.def) && briefGaps(briefText(turn.message, turn.history)).length > 0;
        messages.push({
            role: 'user',
            content: answerTurn
                ? '[Instructions from the system — not written by the user]\nThe user answered your questions. End this turn by CALLING builder_write_plan now; put anything still open under assumptions.'
                : askFirst
                    ? '[Instructions from the system — not written by the user]\nPlan first, new automation: if the user asked for one, call builder_ask_questions now (at most 4 questions, each with suggested answers) about what the request leaves open: where it starts, where the data comes from, who is involved, what should exist at the end. If they only asked a question, your answer is complete: reply with nothing more.'
                    : '[Instructions from the system — not written by the user]\nPlan first: if the user asked for a change or a new automation, end this turn by calling builder_write_plan. If they only asked a question, your answer is complete: reply with nothing more.',
        });
        return 'continue';
    }
    // An approved build is finished when its checklist is. A model that
    // stops with items open (the owner's "I can't remove steps") gets one
    // push to finish them, mark them done, or say what blocks it.
    if (approvedPlan && !loop.buildGuardUsed && !turn.lastFinalized && (draftWrap._todos || []).some((/** @type {{ text: string, done: boolean }} */ t) => !t.done)) {
        loop.buildGuardUsed = true;
        const open = (draftWrap._todos || []).map((/** @type {{ text: string, done: boolean }} */ t, /** @type {number} */ i) => (t.done ? null : `${i}) ${t.text}`)).filter(Boolean).join('; ');
        log.warn(`[AutomationBuilder] round ${iter} ended an approved build with open plan steps — nudging once`);
        messages.push({ role: 'assistant', content: response.content });
        messages.push({
            role: 'user',
            content: `[Instructions from the system — not written by the user]\nThe user approved the plan, so building it is your job now. These steps are still open: ${open}. Do them with the build tools, or, if they are already done, mark them with builder_set_plan({markDone:[indices]}). If something blocks you, say exactly what and stop.`,
        });
        return 'continue';
    }
    // Assistant produced a final message; we're done with this turn.
    return 'break';
}

module.exports = { afterToolLessRound, endsInQuestion, INVALID_ARGS_MAX_RETRIES };
