/**
 * cutOffContinuation.mts: direct chat's answer to a primary reply that stopped
 * at the output cap without a tool call (core/agentRuntime/chatStream/lengthContinuation.mts
 * holds the rules; this is the direct chat loop around them).
 *
 * Text: ask for the rest (the partial text and a short note, prompt-only),
 * until the answer ends or the continuations are spent. No text (cut off inside
 * a tool call): re-run the primary round once with the model's maximum. When
 * nothing is left to try, the turn is marked (`lengthLimited`, SSE
 * `length_limit`). The pieces stream into the same bubble; a repeat the model
 * starts with is dropped from the stored answer and the bubble replaced with it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const cont = nodeRequire('../../../core/agentRuntime/chatStream/lengthContinuation.mts') as typeof import('../../../core/agentRuntime/chatStream/lengthContinuation.mts');
const { resolveMaxOutputTokens, MODEL_MAX_OUTPUT } = nodeRequire('../../../core/llm/outputBudget.mts') as typeof import('../../../core/llm/outputBudget.mts');
const { isTruncatedStop } = nodeRequire('../../../core/llm/toolLoop') as { isTruncatedStop(reason: string | null | undefined): boolean };
const log = nodeRequire('../../../telemetry/log') as { info(msg: string): void; warn(msg: string): void };

/** The part of the direct chat turn this reads and writes (routes/ai/directChat/turnState.js). */
export interface CutOffDirectTurn {
    clientGone?: boolean;
    streamToolCalls: unknown[];
    askForm?: unknown;
    streamUsage?: { stop_reason?: string } | null;
    fullContent: string;
    modelId: string;
    chatOptions: { maxTokens: number };
    messages: unknown[];
    directChatTools: unknown[];
    lengthLimited?: boolean;
    send: (event: string, data: Record<string, unknown>) => void;
}

export interface CutOffSteps {
    /** The primary round, with the turn's chatOptions (raised for a re-run). */
    primary: () => Promise<void>;
    /** One continuation round over the turn's messages, with these options. */
    stream: (options: Record<string, unknown>) => Promise<void>;
    /** Book the usage of the round just streamed. */
    logUsage: () => Promise<void>;
}

/** One cut-off round handled: false when the loop should stop. */
async function nextRound(turn: CutOffDirectTurn, cut: import('../../../core/agentRuntime/chatStream/lengthContinuation.mts').CutOffState, piece: string, steps: CutOffSteps): Promise<boolean> {
    const raiseTo = resolveMaxOutputTokens(turn.modelId, MODEL_MAX_OUTPUT);
    const { step } = cont.nextAfterCutOff(cut, { content: piece, roundMaxTokens: turn.chatOptions.maxTokens, raiseTo });
    if (step === 'settle') return false;
    turn.streamUsage = null;
    if (step === 'raise') {
        log.warn(`[DirectChat] Answer hit the output cap (${turn.chatOptions.maxTokens}) before any text — re-running with ${raiseTo}`);
        turn.chatOptions = { ...turn.chatOptions, maxTokens: raiseTo };
        await steps.primary();
        return true;
    }
    log.info(`[DirectChat] Answer hit the output cap — asking for the rest (continuation ${cut.count})`);
    turn.messages.push(...cont.continuationMessages(piece));
    const tools = turn.directChatTools.length > 0 ? turn.directChatTools : undefined;
    // The whole history, not a chained response id: the continuation reads its own partial text.
    await steps.stream({ ...turn.chatOptions, previousResponseId: undefined, tools, toolChoice: tools ? 'auto' : undefined });
    await steps.logUsage();
    return true;
}

/** Continue (or re-run) a primary reply that stopped at the output cap. */
export async function continueCutOffAnswer(turn: CutOffDirectTurn, steps: CutOffSteps): Promise<void> {
    const cut = cont.newCutOffState();
    let roundStart = 0;
    const cutOff = () => !turn.clientGone && turn.streamToolCalls.length === 0 && !turn.askForm && isTruncatedStop(turn.streamUsage?.stop_reason ?? null);
    while (cutOff()) {
        const piece = turn.fullContent.slice(roundStart);
        const start = turn.fullContent.length;
        if (!(await nextRound(turn, cut, piece, steps))) break;
        roundStart = start;
    }
    if (cut.limited) {
        turn.lengthLimited = true;
        turn.send('length_limit', {});
    }
    if (!cut.text) return;
    const joined = cont.joinContinuation(cut.text, turn.fullContent.slice(roundStart));
    if (joined === turn.fullContent) return;
    turn.fullContent = joined;
    turn.send('content_replace', { text: joined });
}

/** The primary round, then its continuation when it stopped at the output cap. */
export async function primaryToTheEnd(turn: CutOffDirectTurn, steps: CutOffSteps): Promise<void> {
    await steps.primary();
    await continueCutOffAnswer(turn, steps);
}
