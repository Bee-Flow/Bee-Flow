/**
 * The answer a chat turn still owes when its tool rounds are used up (routes/ai/directChat/toolLoopRounds.js).
 *
 * A turn runs at most MAX_STREAM_TOOL_ROUNDS rounds of tool calls. A model that still asks for a tool in the last
 * one used to end the turn there: the person saw the narration of that round ("Now I check the labels.") and no
 * conclusion, or, when every round was silent, the empty-answer line, while a new version of their file had been
 * written. The turn now gets one closing round in which no tool may be called (the tools stay defined: a history
 * with tool calls needs them), told to answer now.
 *
 *   answerIfOwed(turn, loop, io)                                      that round, when it is due
 *   owesAnswer({ pendingToolCalls, rounds, maxRounds, clientGone })   whether it is due
 *   closingGuard(stepGuard)                                           the round's system note
 *   closingOptions(chatOptions, tools)                                its stream options
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const CLOSING_NOTE = 'No more tool calls in this answer: the tools for it are used up. Write the answer to the person now, '
    + 'in the language of their message: what is done, as it now is (name the new version of a file you changed), and in one sentence '
    + 'what is not done yet and what they can ask next. Never tell the order of your steps or what you did not read; never start a new step.';

export interface ClosingState { pendingToolCalls: number; rounds: number; maxRounds: number; clientGone?: boolean }

/** The turn stopped at the round cap with tool calls it could not run: the person has no answer yet. */
export function owesAnswer(state: ClosingState): boolean {
    return !state.clientGone && state.pendingToolCalls > 0 && state.rounds >= state.maxRounds;
}

/** The step machine's guard (when a skill pipeline is running), then the closing note. */
export function closingGuard(stepGuard: string | null | undefined): string {
    return stepGuard ? `${stepGuard}\n\n${CLOSING_NOTE}` : CLOSING_NOTE;
}

/** The closing round's options: no chaining, the tools defined and none to be called. */
export function closingOptions<T extends Record<string, unknown>>(chatOptions: T, tools: readonly unknown[]): T & { previousResponseId: undefined; tools: unknown[] | undefined; toolChoice: 'none' | undefined } {
    const has = tools.length > 0;
    return { ...chatOptions, previousResponseId: undefined, tools: has ? [...tools] : undefined, toolChoice: has ? 'none' : undefined };
}

/** The turn as the closing round reads and changes it (routes/ai/directChat/turnState.js). */
export interface ClosingTurn {
    streamToolCalls: unknown[];
    clientGone?: boolean;
    muteAssistantText?: boolean;
    chatOptions: Record<string, unknown>;
    directChatTools: unknown[];
}
export interface ClosingLoop { setVolatileGuard(text: string | null): void; layoutVolatile(): void; traceStablePrefix(label: string): void }
export interface ClosingIo {
    rounds: number;
    maxRounds: number;
    /** The step machine's guard for this round (null without a skill pipeline). */
    stepGuard(): string | null | undefined;
    /** Keep what the last round said, before the closing round streams. */
    closeRound(): void;
    stream(options: Record<string, unknown>): Promise<unknown>;
    warn?(message: string): void;
}

/** The closing round, when the turn owes the person an answer; what that round asks for is never run. True when it ran. */
export async function answerIfOwed(turn: ClosingTurn, loop: ClosingLoop, io: ClosingIo): Promise<boolean> {
    if (!owesAnswer({ pendingToolCalls: turn.streamToolCalls.length, rounds: io.rounds, maxRounds: io.maxRounds, clientGone: turn.clientGone })) return false;
    (io.warn ?? ((m: string) => (nodeRequire('../../../telemetry/log.js') as { warn: (m: string) => void }).warn(m)))(
        `[DirectChat] Tool rounds used up (${io.maxRounds}) with a tool still asked for: one closing round without tools`);
    io.closeRound();
    turn.streamToolCalls = [];
    loop.setVolatileGuard(closingGuard(io.stepGuard()));
    loop.layoutVolatile();
    loop.traceStablePrefix('closing');
    turn.muteAssistantText = false;
    await io.stream(closingOptions(turn.chatOptions, turn.directChatTools));
    turn.streamToolCalls = [];
    return true;
}
