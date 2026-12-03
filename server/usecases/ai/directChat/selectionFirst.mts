/**
 * Where the file-panel selection of a turn sits in the request: at the start of the person's own message, so it is
 * the first thing the model reads about the task. A system message would be lifted into the system prompt by a hosted
 * adapter, far from the person's words, and a short "maak dit korter" would read as a follow-up of the previous answer.
 *
 * The block was resolved and scanned by the Privacy Shield before (./fileSelection.mts); it is placed after the input
 * gates, so the stored message and its tokenised copy stay the person's own words. Pure: changes the message list in
 * place.
 */

/** What follows the selection block, before the person's words. */
export const PERSON_HEADING = "## The person's message";

type Part = { type?: string; text?: string } & Record<string, unknown>;
type Message = { role?: string; content?: unknown };

/** Put the selection block in front of the last user message of `messages`; true when it was placed. */
export function putSelectionFirst(messages: Message[], block: string | null | undefined): boolean {
    const head = typeof block === 'string' ? block.trim() : '';
    if (!head) return false;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const m = messages[i];
        if (!m || m.role !== 'user') continue;
        if (typeof m.content === 'string') {
            m.content = `${head}\n\n${PERSON_HEADING}\n${m.content}`;
            return true;
        }
        if (Array.isArray(m.content)) {
            m.content = [{ type: 'text', text: `${head}\n\n${PERSON_HEADING} (and what it holds, below)` } as Part, ...(m.content as Part[])];
            return true;
        }
        return false;
    }
    return false;
}
