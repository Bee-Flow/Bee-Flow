/** The same single answer for the open editor and its saved conversation.
 * A tool round can contain narration before the action, even when the action
 * fails. Keep it in the provider's context only. Notices and decision cards
 * still go straight to the editor. No extra call to the model is necessary. */
import type { BuilderTurn } from './turnClosing.js';
import { sayTurnLine, type TurnLine } from './turnLine.mts';
import { unresolvedTests } from './testReport.mts';
import { codeComponentNodes } from '../../../appStudio/code/codeComponents.mts';
import { menuChange } from '../../../shared/appDefinition/menuAppearance.mts';

type AnswerContext = {
    send: (event: string, data: Record<string, unknown>) => void;
    proseParts: string[];
    locale?: string | null;
    failed: boolean;
};

export function buildSummary(value: unknown): string | undefined {
    if (typeof value !== 'string') return;
    const line = value.trim();
    if (!line || line.length > 420 || line.includes('```') || line.includes('~~~')) return;
    return line;
}

/** When the model omits a summary, describe the actual, committed change.
 * Never repeat a source identifier, path, or arbitrary label in this line. */
export function draftResult(before: unknown, def: Record<string, unknown>, changed?: Set<string>): TurnLine | undefined {
    const screens = Array.isArray(def.screens) ? def.screens : [];
    if (changed?.size) {
        const count = screens.filter(screen => codeComponentNodes({ screens: [screen] })
            .some(({ props }) => typeof props.component === 'string' && changed.has(props.component))).length;
        if (count > 1) return { key: 'studio_conversation.saved_screens', vars: { count } };
        if (count === 1) return { key: 'studio_conversation.saved_screen' };
    }
    if (menuChange(before, def)) return { key: 'studio_conversation.saved_menu' };
}

function closingText(turn: BuilderTurn, locale: AnswerContext['locale']) {
    if (!turn.modelEndedTurn && !turn.lastFinalized) return;
    const pending = unresolvedTests(turn);
    if (pending) return sayTurnLine(locale, pending);
    if (turn.modelEndedTurn) return turn.answer;
    return turn.summary ?? sayTurnLine(locale, turn.draftResult ?? {
        key: turn.builtThisTurn ? 'studio_conversation.saved_draft' : 'studio_conversation.checked_draft',
    });
}

export async function finishAnswer(turn: BuilderTurn, ctx: AnswerContext) {
    if (ctx.failed || turn.persistBroken || turn.clientGone || turn.proposedPlan || turn.reviewQuestions || turn.heldChange) return;
    const content = await closingText(turn, ctx.locale);
    if (!content) return;
    ctx.proseParts.push(content);
    ctx.send('message', { content });
}
