/**
 * lengthContinuation.mts: what a chat turn does when a round stops at the
 * output cap (stop reason max_tokens / length) instead of finishing.
 *
 *   - A round that wrote text and was cut off continues: the partial text goes
 *     back as an assistant turn with a short "continue exactly where you
 *     stopped" note (prompt-only, never stored), and the pieces are joined into
 *     one answer. At most CHAT_LENGTH_CONTINUATIONS times per turn.
 *   - A round that was cut off inside a tool call (no text, the call dropped as
 *     unparseable or missing) re-runs once with the cap raised to the model's
 *     maximum: a whole document travels as one tool call and only more room
 *     helps.
 *   - When that is spent and the answer is still cut off, the turn says so: the
 *     stored answer carries `lengthLimited` and the client shows a notice with
 *     a Continue button.
 *
 * Anthropic's guidance for stop_reason max_tokens is exactly this: continue the
 * text, retry a truncated tool_use with a higher limit
 * (platform.claude.com/docs/en/build-with-claude/handling-stop-reasons).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const { envInt } = nodeRequire('../../../utils/envNumber.mts') as typeof import('../../../utils/envNumber.mts');

/** The note that asks for the rest. Prompt-only: it never reaches the stored conversation. */
export const CONTINUE_NOTE = 'Your previous reply was cut off by the output length limit. Continue exactly where it stopped: do not repeat anything already written, do not start over and do not mention the interruption.';

/** How many times one turn continues a cut-off answer. 0 turns continuation off. */
export function maxContinuations(): number {
    return envInt('CHAT_LENGTH_CONTINUATIONS', 3, { min: 0, max: 20 });
}

interface ContinuationMessage { role: 'assistant' | 'user'; content: string; [key: string]: unknown }

/** The prompt-only pair that asks the model to go on after `partial`. */
export function continuationMessages(partial: string): ContinuationMessage[] {
    return [
        { role: 'assistant', content: partial },
        { role: 'user', content: CONTINUE_NOTE },
    ];
}

/** The shortest repeat worth removing: below this an overlap is as likely a coincidence. */
const MIN_OVERLAP = 20;
/** The longest tail compared, to keep the join cheap on a very long answer. */
const MAX_OVERLAP = 2000;

/**
 * `before` and the continuation `next` as one text. A model that starts over
 * (next repeats all of before) or repeats the last part of before loses the
 * repeat; anything else is joined as is, since the cut can fall mid-word.
 */
export function joinContinuation(before: string, next: string): string {
    if (!before) return next;
    if (!next) return before;
    if (before.length >= MIN_OVERLAP && next.startsWith(before)) return next;
    for (let k = Math.min(before.length, next.length, MAX_OVERLAP); k >= MIN_OVERLAP; k--) {
        if (before.endsWith(next.slice(0, k))) return before + next.slice(k);
    }
    return before + next;
}

/** What one turn has done about cut-off rounds so far. */
export interface CutOffState {
    /** The text of the cut-off rounds, joined. */
    text: string;
    /** How many characters those rounds streamed to the client (before the join dropped any repeat). */
    streamed: number;
    /** Continuations spent. */
    count: number;
    /** Whether the one raised re-run after a cut-off tool call was spent. */
    raised: boolean;
    /** The answer is still cut off with nothing left to try. */
    limited: boolean;
}

export function newCutOffState(): CutOffState {
    return { text: '', streamed: 0, count: 0, raised: false, limited: false };
}

/**
 * The next step after a round stopped at the cap without a usable tool call.
 *   'raise'    — no text: re-run with `raiseTo` (the model's maximum);
 *   'continue' — text: ask for the rest (push continuationMessages);
 *   'settle'   — nothing left to try; the turn ends as it is.
 * Updates `state`.
 */
export function nextAfterCutOff(state: CutOffState, { content, roundMaxTokens, raiseTo }: { content: string; roundMaxTokens: number | null | undefined; raiseTo: number }): { step: 'raise' | 'continue' | 'settle' } {
    if (!content || !content.trim()) {
        if (state.raised || !roundMaxTokens || raiseTo <= roundMaxTokens) return { step: 'settle' };
        state.raised = true;
        return { step: 'raise' };
    }
    if (state.count >= maxContinuations()) {
        state.limited = true;
        return { step: 'settle' };
    }
    state.count += 1;
    state.streamed += content.length;
    state.text = joinContinuation(state.text, content);
    return { step: 'continue' };
}

/** What the cut-off steps of a turn read and write: the agent runtime's turn (./turnLoop). */
export interface CutOffTurn {
    modelToUse: string;
    messageMetadata: Record<string, unknown>;
    messages: unknown[];
    onEvent: (event: string, data: Record<string, unknown>) => void;
}

const log = nodeRequire('../../../telemetry/log') as { info(msg: string): void; warn(msg: string): void };

/**
 * A round that stopped at the output cap without a tool call. 'again' when the
 * loop should run another round (a continuation, or a re-run with the model's
 * maximum), else 'settle': the round is final, and `cut.limited` says the
 * answer stays cut off (the turn then says so: `length_limit`, and the stored
 * answer carries `lengthLimited`). What is pushed here is prompt-only.
 */
export function afterCutOffRound(t: CutOffTurn, cut: CutOffState, { contentBuffer, roundMaxTokens }: { contentBuffer: string; roundMaxTokens: number | null | undefined }): 'again' | 'settle' {
    const { resolveMaxOutputTokens, MODEL_MAX_OUTPUT } = nodeRequire('../../llm/outputBudget.mts') as typeof import('../../llm/outputBudget.mts');
    const raiseTo = resolveMaxOutputTokens(t.modelToUse, MODEL_MAX_OUTPUT);
    const { step } = nextAfterCutOff(cut, { content: contentBuffer, roundMaxTokens, raiseTo });
    if (step === 'raise') {
        log.warn(`[AgentRuntime] Round hit the output cap (${roundMaxTokens}) before any text — re-running with ${raiseTo}`);
        t.messageMetadata._maxTokensOverride = raiseTo;
        return 'again';
    }
    if (step === 'continue') {
        log.info(`[AgentRuntime] Answer hit the output cap — asking for the rest (continuation ${cut.count})`);
        t.messages.push(...continuationMessages(contentBuffer));
        return 'again';
    }
    if (cut.limited) {
        t.messageMetadata._lengthLimited = true;
        t.onEvent('length_limit', {});
    }
    return 'settle';
}

/**
 * The final round's text after any continued pieces, as one answer. When the
 * join dropped a repeat the model started with, the client's bubble is replaced
 * with the joined text, so what is shown is what is stored.
 */
export function joinCutOffText(t: Pick<CutOffTurn, 'onEvent'>, cut: CutOffState, contentBuffer: string): string {
    if (!cut.text) return contentBuffer;
    const joined = joinContinuation(cut.text, contentBuffer || '');
    if (joined.length < cut.streamed + (contentBuffer || '').length) t.onEvent('content_replace', { text: joined });
    return joined;
}
