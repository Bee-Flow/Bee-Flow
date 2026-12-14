/**
 * App Studio Builder: a turn that would end on an announcement.
 *
 * The model's last message is what the person reads as the answer to their request. A closing
 * that only says what the model is about to do ("Ik bekijk eerst de opslagactie en de tabel.",
 * "Let me check the form first…") ends the turn with that work undone and without saying so: the
 * person reads a promise. Such a closing gets one more round (once per turn, buildRound.js
 * settleToolLessRound) with a note that asks for the work itself, or for the closing the prompt
 * asks for: what changed, and plainly what was not done and why.
 */

type ThinkingPart = { text: string; signature?: string };
type Message = { role: string; content: string; thinking?: ThinkingPart[] };

// The opening of an announcement, Dutch and English: "Ik bekijk eerst", "Ik ga nu", "Eerst",
// "Let me", "I'll", "I am going to", "First, I". Read at the start of the closing only.
const ANNOUNCES_RE = /^(?:ik\s+(?:ga|bekijk|kijk|zal|controleer|check|lees|pak|begin|zoek)\b|eerst\b|nu\s+(?:ga|ik)\b|let\s+me\b|i(?:'ll|\s+will|\s+am\s+going\s+to|'m\s+going\s+to)\b|first(?:,|\s+i\b)|now\s+i\b|next,?\s+i\b)/i;
// An announcement is short: a closing that starts like one and then reports what was done is longer.
const ANNOUNCEMENT_MAX_CHARS = 240;

/** True when the closing message only announces work ("Ik bekijk eerst …", "Let me …", or a line that trails off). */
export function announcesInsteadOfClosing(content: unknown): boolean {
    const text = typeof content === 'string' ? content.trim() : '';
    if (!text || text.length > ANNOUNCEMENT_MAX_CHARS) return false;
    if (text.endsWith('…') || text.endsWith('...') || text.endsWith(':')) return true;
    return ANNOUNCES_RE.test(text);
}

export const CLOSING_NOTE = '[Instructions from the system — not written by the user]\n'
    + 'Your last message only announces work, and the turn ends on it: the user reads a promise. '
    + 'If that work is still needed, do it now with tool calls. Otherwise write the closing message, in the user\'s language: '
    + 'what you changed, and plainly what you did not do of what was asked, and why.';

/** The closing as the model wrote it, then the note that asks for the work or a true closing. */
export function closingRetryMessages(content: string, thinkingForReplay: ThinkingPart[]): Message[] {
    return [
        { role: 'assistant', content, ...(thinkingForReplay.length ? { thinking: thinkingForReplay } : {}) },
        { role: 'user', content: CLOSING_NOTE },
    ];
}

/** Once per turn (`state.closingNudged`): a closing that only announces work gets the note and another round; true when it did. */
export function askForClosingOnce(state: { closingNudged?: boolean }, content: unknown, thinkingForReplay: ThinkingPart[], messages: Message[]): boolean {
    if (state.closingNudged || !announcesInsteadOfClosing(content)) return false;
    state.closingNudged = true;
    messages.push(...closingRetryMessages(String(content), thinkingForReplay));
    return true;
}
