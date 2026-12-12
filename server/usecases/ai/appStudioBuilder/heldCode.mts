/**
 * App Studio Builder: a call after which app code reaches more is held for the user's confirmation
 * (heldChanges.mts runs every builder call through runBuilderCall, which asks this file).
 */

import { randomUUID } from 'node:crypto';
import { codeWidening } from '../../../appStudio/codeReachPolicy.mts';
import { APPLY, MAX_HELD_ARGS_CHARS, SKIP, WAITS_MSG, appliedAs, isObj, localCard, oneLine } from './heldCard.mts';
import type { ConfirmCard, Send, TurnLike } from './heldCard.mts';

type Obj = Record<string, unknown>;

/**
 * After a builder call: when app code now reaches more than before it (a component made public,
 * a code event that newly runs a step sending data out of Bee Flow), the call is undone and held
 * for the user's confirmation on a card listing each widening. Null when nothing widened.
 */
export function holdCodeWidening({ name, args, before, result }: { name: string; args: unknown; before: unknown; result: unknown }, turn: TurnLike, ctx: { draftWrap: unknown; send: Send }): Obj | null {
    if (!isObj(result) || result.error || !isObj(ctx.draftWrap)) return null;
    const widened = codeWidening(before, ctx.draftWrap.def);
    if (!widened.length) return null;
    ctx.draftWrap.def = before; // undone: it runs again only on the user's "apply"
    const a = isObj(args) ? args : {};
    if (JSON.stringify(a).length > MAX_HELD_ARGS_CHARS) return { error: `${name} lets app code reach more and needs the user's confirmation, but this call is too large to hold for it. Split it into smaller calls.` };
    const prompt = `This change lets app code reach more: ${widened.slice(0, 6).map(oneLine).join(' ')}${widened.length > 6 ? ' …' : ''} Apply it?`;
    const card: ConfirmCard = { id: `confirm_${randomUUID()}`, header: 'Confirm change to app code', prompt: prompt.slice(0, 1000), options: [APPLY, SKIP] };
    turn.heldChange = { name, args: a, prompt: card.prompt, widens: widened.map((w) => oneLine(w).slice(0, 300)), ...appliedAs(ctx.draftWrap) };
    ctx.send('review_questions', { questions: [localCard(card, ctx.draftWrap)] });
    return {
        error: `Not applied yet: after ${name} app code would reach more (made public, or sending data out of Bee Flow), so it waits for the user's confirmation (the chat shows them a card). End your turn now with one short sentence on what waits. Do not call it again: when they confirm, it is applied for you.`,
        msg: WAITS_MSG,
    };
}
