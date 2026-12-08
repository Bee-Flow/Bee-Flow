/**
 * cardTurnEnd.mts: in direct chat, a round that only showed cards under the answer's text ends the turn.
 *
 * A card tool (a show_* widget, show_ui, show_visual) draws something for the person and tells the model only
 * "shown". The round after it used to cost a full model call for a closing sentence the answer did not need. When
 * every tool call of a round is such a tool, every one of them showed its card, and the assistant has already written
 * visible text in this turn, the turn ends there (routes/ai/directChat/toolLoopRounds.js). The prompt tells the model
 * so (core/conversation/surfaceGuidance.mts): text first, the card last.
 *
 * The turn goes on as before when the round also ran another tool (a search, a file, ask_user), when a card failed
 * (the model must fix it), when a visual lost a part (the model reads what was removed), and when nothing was written
 * yet (a card alone is no answer).
 *
 * What is stored is an ordinary answer: its text and the cards. Direct chat replays earlier turns as plain user and
 * assistant text, so no tool call is left without its result. One thing is cleared: the provider-side chain of the
 * OpenAI Responses API points at a response that ends on tool calls it never got results for, so the turn drops it
 * (`lastResponseId`) and its stored copy (`endedOnCard`, usecases/ai/directChat/finalizeRows.js); the next turn sends
 * the conversation in full.
 *
 * Agent chat does not end a turn this way: its stored history carries the tool calls and a separate final answer.
 *
 *   CHAT_END_TURN_AFTER_CARD   1 (default) = as above; 0 = a model round follows every card, as before
 */

import { envInt } from '../../../utils/envNumber.mts';
import { isA2uiToolName, a2uiOf } from '../../../core/conversation/a2uiTool.mts';
import { SHOW_VISUAL_TOOL_NAME } from '../../../core/conversation/a2uiVisual.mts';

export function endTurnAfterCardEnabled(): boolean {
    return envInt('CHAT_END_TURN_AFTER_CARD', 1, { min: 0 }) !== 0;
}

/** A tool that only draws something for the person: a show_* widget, show_ui or show_visual. */
export function isCardTool(name: unknown): boolean {
    return isA2uiToolName(name) || name === SHOW_VISUAL_TOOL_NAME;
}

export interface RoundResult { _toolName?: string; _toolResult?: unknown }

/** The call was a card tool, its card is shown, and its result holds nothing the model still has to read. */
function cardShown(result: RoundResult): boolean {
    if (!isCardTool(result._toolName) || !a2uiOf(result._toolResult)) return false;
    const { error, result: text } = result._toolResult as { error?: unknown; result?: unknown };
    return !error && typeof text !== 'string';
}

/** The turn as this module reads and changes it (routes/ai/directChat/turnState.js). */
export interface CardTurn {
    fullContent: string;
    displaySegments: { hasSegments(): boolean };
    streamToolCalls: unknown[];
    lastResponseId?: string | null;
    endedOnCard?: boolean;
}

/**
 * Whether the round that just ran ends the turn; when it does, the turn is left as a finished one: no tool call
 * pending and no provider-side chain to continue from.
 */
export function endTurnOnCards(turn: CardTurn, results: readonly RoundResult[]): boolean {
    if (!endTurnAfterCardEnabled() || results.length === 0 || !results.every(cardShown)) return false;
    const wroteText = turn.fullContent.trim().length > 0 || turn.displaySegments.hasSegments();
    if (!wroteText) return false;
    turn.streamToolCalls = [];
    turn.lastResponseId = null;
    turn.endedOnCard = true;
    return true;
}
