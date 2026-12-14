/** Owner confirmation for a code change that makes a component public or enables an outbound action. */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { codeAccessChanges, codeAccessLine, type CodeAccessChange } from '../../../appStudio/codeReachPolicy.mts';
import { resultProblem, separateEvents } from './codeWiring.mts';
import { APPLY, MAX_HELD_ARGS_CHARS, SKIP, WAITS_MSG, appliedAs, isObj, localCard, oneLine, wordsOf } from './heldCard.mts';
import type { ConfirmCard, Send, TurnLike } from './heldCard.mts';

type Obj = Record<string, unknown>;
const nodeRequire = createRequire(import.meta.url);
const { fill } = nodeRequire('../../../i18n/translate') as { fill: (text: string, vars: Record<string, unknown>) => string };
const { GUI_DEFAULTS } = nodeRequire('../../../i18n/defaults/en') as { GUI_DEFAULTS: Record<string, string> };

function question(change: CodeAccessChange, words?: Record<string, string>) {
    const say = (key: string) => words?.[key] || GUI_DEFAULTS['studio_builder_lines.code_' + key];
    if (change.kind === 'public') return fill(say('live'), { component: change.component });
    const ai = change.fresh.every(kind => kind === 'ai_generate' || kind === 'ai_extract');
    const { component, event } = change.wiring;
    return fill(say(ai ? 'ai' : 'external'), { component, event, steps: change.fresh.join(', ') });
}

/** A held call is undone. Where a single binding can be isolated, retain only the internal part. */
export function holdCodeWidening({ name, args, before, result }: { name: string; args: unknown; before: unknown; result: unknown }, turn: TurnLike, ctx: { draftWrap: unknown; send: Send }): Obj | null {
    if (!isObj(result) || result.error || !isObj(ctx.draftWrap)) return null;
    const after = ctx.draftWrap.def;
    const problem = resultProblem(name, before, after);
    if (problem) {
        ctx.draftWrap.def = before;
        return { error: problem };
    }
    const changes = codeAccessChanges(before, after);
    if (!changes.length) return null;
    ctx.draftWrap.def = before;
    const separate = separateEvents(name, before, after, changes);
    const held = separate ?? { name, args: isObj(args) ? args : {} };
    const words = wordsOf(ctx.draftWrap)?.code;
    const lines = changes.map(change => question(change, words));
    if (separate) lines.unshift(words?.separate || GUI_DEFAULTS['studio_builder_lines.code_separate']);
    const prompt = oneLine(lines.join(' '));
    if (JSON.stringify(held.args).length > MAX_HELD_ARGS_CHARS || prompt.length > 1000) {
        return { error: `${name} needs confirmation but exceeds the size of one review. Split it into smaller calls.` };
    }
    const card: ConfirmCard = { id: `confirm_${randomUUID()}`, header: 'Confirm change to app code', prompt, options: [APPLY, SKIP] };
    const widens = changes.map(codeAccessLine);
    turn.heldChange = { name: held.name, args: held.args, prompt, widens, ...appliedAs(ctx.draftWrap) };
    ctx.send('review_questions', { questions: [localCard(card, ctx.draftWrap)] });
    if (separate) {
        ctx.draftWrap.def = separate.draft;
        return { partial: true, pendingConfirmation: true, connected: 'Internal events only. The outbound event awaits owner confirmation. End the turn here.' };
    }
    return {
        error: `Not applied yet: after ${name} app code would reach more (made public, or sending data out of Bee Flow), so it waits for the user's confirmation (the chat shows them a card). End your turn now with one short sentence on what waits. Do not call it again: when they confirm, it is applied for you.`,
        msg: WAITS_MSG,
    };
}
