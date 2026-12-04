// @typecheck strict
/**
 * Direct-chat display segments.
 *
 * In the streamed tool loop, text the model emits BEFORE a tool call (the
 * "Ik zoek het even voor je op." preamble) is streamed live, then the server
 * resets its accumulator (`fullContent = ''`) for the follow-up round — but
 * the client keeps appending every 'content' event verbatim. The result:
 *   - live view: "…find anything." + "Good, I have…" glue into
 *     "anything.Good, I have" (the reported missing-space symptom);
 *   - persistence: only the LAST round's text is saved, so the preamble
 *     silently vanishes on reload (and on the end-of-turn PII
 *     content_replace) — live view and stored view diverge.
 *
 * This helper records each finished round's visible text and:
 *   1. lazily emits exactly ONE '\n\n' separator before the FIRST visible
 *      text of the next round (lazy → a tool-only or muted pipeline round
 *      never leaves a stray blank paragraph);
 *   2. joins all segments for persistence so the stored message matches what
 *      was streamed.
 *
 * Wiring rule: ONLY the follow-up stream callback gets the wrapped
 * streamContent — the primary stream never needs a separator, and wrapping it
 * would prepend one to retried primary streams.
 *
 * What the person keeps (`answer`): when the turn ends with a final text, the
 * short lines of earlier rounds are narration between tool calls ("Ik
 * controleer het bestand nu.") and are left out, so the answer does not open
 * with them. An earlier round longer than a line of narration is content and
 * stays; a turn without a final text keeps every round.
 */

/** Characters up to which an earlier round's text counts as a line of narration. */
const NARRATION_MAX_CHARS = 400;

function createDisplaySegments() {
    /** @type {string[]} */
    const segments = [];
    let pendingSeparator = false;

    /**
     * Join all recorded segments + the final round's text with paragraph
     * breaks — the persisted content now matches the streamed view.
     * @param {string} fullContent
     */
    const joinFinal = (fullContent) => [...segments, fullContent]
        .filter(s => s && s.trim())
        .join('\n\n');

    return {
        /**
         * Record the finished round's visible text. Call at each round
         * boundary BEFORE `fullContent` is reset. Rounds without visible text
         * (tool-only, muted pipeline steps) record nothing and never arm the
         * separator.
         * @param {string} fullContent
         */
        onRoundEnd(fullContent) {
            if (fullContent && fullContent.trim()) {
                segments.push(fullContent);
                pendingSeparator = true;
            }
        },

        /**
         * Wrap a streamContent(text) sink so the first visible text after a
         * recorded round is preceded by exactly one paragraph break. The
         * separator bypasses the untokeniser (it's pure whitespace) via the
         * raw `send` channel.
         * @param {(text: string) => void} streamContent
         * @param {(arg0: string, arg1: { text: string; }) => void} send
         * @returns {(text: string) => void}
         */
        wrapStreamContent(streamContent, send) {
            return (text) => {
                if (pendingSeparator && text) {
                    pendingSeparator = false;
                    send('content', { text: '\n\n' });
                }
                streamContent(text);
            };
        },

        /** True when at least one earlier round produced visible text. */
        hasSegments() {
            return segments.length > 0;
        },

        joinFinal,

        /**
         * The answer the person keeps, and how many narration lines it left out.
         * @param {string} fullContent  the final round's text
         * @returns {{ content: string, dropped: number }}
         */
        answer(fullContent) {
            if (!fullContent || !fullContent.trim()) return { content: joinFinal(fullContent), dropped: 0 };
            const kept = segments.filter(s => s.trim().length > NARRATION_MAX_CHARS);
            const content = [...kept, fullContent].filter(s => s.trim()).join('\n\n');
            return { content, dropped: segments.filter(s => s.trim()).length - kept.length };
        },
    };
}

module.exports = { createDisplaySegments };
