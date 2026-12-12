/**
 * The budget of one assistant turn in the Data area, estimated at four characters per token (no
 * tokenizer: the estimate is the same for every provider and costs nothing).
 *
 *   STUDIO_DATA_TURN_CEILING     tokens the request of any round may hold (default 8000; 0: no ceiling)
 *   STUDIO_DATA_TURN_TOOL_CALLS  tool calls in one turn (default 8; 0: no limit)
 *
 * At the ceiling the turn stops after the round that reached it and says so in the chat; the first
 * round of a turn always runs, so a long request is still answered. A tool's answer is cut at
 * DATA_RESULT_CHARS before the model reads it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

/** The token ceiling of the request of one round (0: none). */
export function dataTurnCeiling(): number {
    return envInt('STUDIO_DATA_TURN_CEILING', 8_000, { min: 0 });
}

/** The tool calls of one turn (0: no limit). */
export function dataTurnToolCalls(): number {
    return envInt('STUDIO_DATA_TURN_TOOL_CALLS', 8, { min: 0 });
}

/** A tool's answer in a data turn is cut here (about 1,500 tokens). */
export const DATA_RESULT_CHARS = 6_000;

/** The focus packet (the IN VIEW note) holds at most this many characters (about 300 tokens). */
export const FOCUS_MAX_CHARS = 1_200;

/** History a data turn carries, in tokens: the last few exchanges. */
export const DATA_HISTORY_TOKENS = 1_200;

/** Tokens for a number of characters. */
export const tokensOf = (chars: number): number => Math.ceil(chars / 4);

/** The estimated tokens of a request: its messages and its tool schemas. */
export function requestTokens(messages: readonly unknown[], tools: readonly unknown[]): number {
    return tokensOf(JSON.stringify(messages).length + JSON.stringify(tools).length);
}

/** Whether a round that is not the first must not run: its request is over the ceiling, or the turn used its tool calls. */
export function overDataBudget(o: { iter: number; messages: readonly unknown[]; tools: readonly unknown[]; toolCalls: number }, limits: { ceiling: number; toolCalls: number } = { ceiling: dataTurnCeiling(), toolCalls: dataTurnToolCalls() }): 'ceiling' | 'tool_calls' | null {
    if (o.iter === 0) return null;
    if (limits.toolCalls > 0 && o.toolCalls >= limits.toolCalls) return 'tool_calls';
    if (limits.ceiling > 0 && requestTokens(o.messages, o.tools) > limits.ceiling) return 'ceiling';
    return null;
}
