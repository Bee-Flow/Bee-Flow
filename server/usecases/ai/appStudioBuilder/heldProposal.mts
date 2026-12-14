/**
 * App Studio Builder: the card of a test-change proposal (app_propose_expectation). The tool checks
 * the proposal first and the build loop holds it after the call: ONE card per cause, every change in
 * it with before and after. ./heldChanges.mts applies it on the user's "apply".
 */

import { randomUUID } from 'node:crypto';
import { APPLY, MAX_HELD_ARGS_CHARS, SKIP, WAITS_MSG, appliedAs, isObj, localCard, oneLine } from './heldCard.mts';
import type { ConfirmCard, Send, TurnLike } from './heldCard.mts';

type Obj = Record<string, unknown>;

export const PROPOSE_EXPECTATION = 'app_propose_expectation';
export const PROPOSE_BASELINE = 'app_propose_baseline';

/** A held call that is a test proposal (an expectation or a baseline): it applies to the tests, never to the draft. */
export const isTestProposal = (name: unknown): boolean => name === PROPOSE_EXPECTATION || name === PROPOSE_BASELINE;

const SHOWN_VALUE_CHARS = 120;

/** An expectation as the card shows it; a value cut to fit ends in "…", so a hidden difference shows. */
const showExpectation = (e: unknown): string => {
    if (!isObj(e)) return '(nothing)';
    if (!Object.hasOwn(e, 'value')) return oneLine(e.op);
    const value = JSON.stringify(e.value ?? null);
    return `${oneLine(e.op)} ${value.length > SHOWN_VALUE_CHARS ? `${value.slice(0, SHOWN_VALUE_CHARS)}…` : value}`;
};

/**
 * After app_propose_expectation checked a proposal: hold it as one card for its cause, with every
 * change before and after, and give the model the result that ends its turn. Null for any other
 * call, and for a refused proposal (the model reads the refusal).
 */
export function holdProposal(name: string, result: unknown, turn: TurnLike, ctx: { send: Send; draftWrap?: unknown }): Obj | null {
    if (name === PROPOSE_BASELINE) return holdBaseline(result, turn, ctx);
    if (name !== PROPOSE_EXPECTATION || !isObj(result) || result.error || !isObj(result.proposal) || typeof result.prompt !== 'string') return null;
    const proposal = result.proposal;
    const changes = Array.isArray(proposal.changes) ? proposal.changes.filter(isObj) : [];
    const args: Obj = { cause: proposal.cause, changes };
    if (JSON.stringify(args).length > MAX_HELD_ARGS_CHARS) {
        return { error: 'This proposal is too large to hold for the user\'s confirmation. Propose fewer changes per cause.' };
    }
    const card: ConfirmCard = {
        id: `confirm_${randomUUID()}`, header: 'Confirm test change', prompt: result.prompt.slice(0, 1000), options: [APPLY, SKIP],
        changes: changes.slice(0, 20).map((c) => ({ test: oneLine(c.test), path: oneLine(c.path), before: showExpectation(c.before), after: showExpectation(c.after) })),
    };
    turn.heldChange = { name, args, prompt: card.prompt, ...appliedAs(ctx.draftWrap) };
    ctx.send('review_questions', { questions: [localCard(card, ctx.draftWrap)] });
    return {
        error: `Not applied yet: a change of what a test expects waits for the user's confirmation (the chat shows them a card with every change before and after). End your turn now with one short sentence on what you proposed and why. Do not call it again: when they confirm, it is applied for you.`,
        msg: WAITS_MSG,
    };
}

/**
 * After app_propose_baseline drew the screen: hold the approval as one card. The assistant never
 * approves a baseline; when the person answers "apply", the look becomes the baseline as their approval.
 */
function holdBaseline(result: unknown, turn: TurnLike, ctx: { send: Send; draftWrap?: unknown }): Obj | null {
    if (!isObj(result) || result.error || !isObj(result.baseline) || typeof result.prompt !== 'string') return null;
    const b = result.baseline;
    const args: Obj = { testId: b.testId, test: b.test, revision: b.revision };
    const card: ConfirmCard = { id: `confirm_${randomUUID()}`, header: 'Approve screen baseline', prompt: result.prompt.slice(0, 1000), options: [APPLY, SKIP] };
    turn.heldChange = { name: PROPOSE_BASELINE, args, prompt: card.prompt, ...appliedAs(ctx.draftWrap) };
    ctx.send('review_questions', { questions: [localCard(card, ctx.draftWrap)] });
    return {
        error: 'Not approved yet: a baseline is approved by a person (the chat shows them a card, and the Tests view shows the two looks). End your turn now with one short sentence on what you changed. Do not call it again: when they confirm, it is approved for them.',
        msg: WAITS_MSG,
    };
}
