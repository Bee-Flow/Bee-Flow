// What an assistant message has to show around its text, read off the message: whether there is privacy
// information to explain, and where its steps stand. Split out of MessageItem/index.tsx.
import type { ChatMessage } from './messageTypes';
import { stepsInTrace } from './stepsPlacement';

/**
 * Whether this turn has anything privacy-related worth showing. The raw-
 * payload transparency used to be reachable only via `count > 0`, so a user
 * with "Show raw payload & token mapping" on but nothing detected saw no
 * confirmation that a scan had run at all (BFSF-291). Any of a tokenised
 * prompt, a raw response or a token map is enough on its own.
 */
export function hasPrivacyInfoOf(msg: ChatMessage): boolean {
    const tok = msg.tokenisationInfo;
    const hasRawPayload = !!(tok?.tokenizedPrompt || tok?.rawResponse || tok?.tokenMap);
    return !!(
        (tok?.count || 0) > 0
        || hasRawPayload
        || ((tok?.attachments || []) as Array<{ timeout?: unknown; overflow?: unknown; reason?: unknown } | null>).some(a => a?.timeout || a?.overflow || a?.reason)
    );
}

/**
 * Whether this answer's steps are shown inside "How I got this answer" rather than above it (stepsPlacement.ts). The
 * panel's own gate is text and no simple mode. One rule for both places, so the steps are never shown twice nor
 * dropped: above while the answer is written, then in the panel. A turn that lost its answer after its work
 * (`interrupted`) is cut off: its calm line points at the steps above it.
 */
export function stepsInTraceOf(msg: ChatMessage, simpleMode: boolean): boolean {
    return stepsInTrace({
        streaming: !!msg.isStreaming,
        failed: !!msg.isError,
        cutOff: !!(msg.stopped || msg.lengthLimited || msg.interrupted),
        traceShown: !simpleMode && !!msg.content,
    });
}
