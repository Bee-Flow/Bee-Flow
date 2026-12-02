/**
 * The composer's Image switch, said once more beside the message it belongs to.
 *
 * The switch is also described in the turn's system block (promptAssembly.js), but that block sits before the whole
 * conversation. A conversation can hold an earlier answer that told the person to switch Image on (it was off then),
 * and a model follows the nearest example: it repeats that tip. So a turn sent with Image on carries a short line at
 * the end of the person's message, for the model only: the stored message and what the person sees stay as typed.
 */

export const IMAGE_ON_REMINDER = '[Note for the assistant, not written by the user: Image is switched on for this message and the image tool is available. If this message asks for an image, call the image tool now; an earlier answer that told the user to switch Image on no longer applies.]';

type Part = { type?: string; text?: string; [key: string]: unknown };
interface Message { role?: string; content?: unknown }

/** Adds the reminder to the last message of the person when this turn was sent with Image on. True when added. */
export function remindImageOn(messages: Message[] | null | undefined, createImage: unknown): boolean {
    if (createImage !== true || !Array.isArray(messages)) return false;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i];
        if (!message || message.role !== 'user') continue;
        if (typeof message.content === 'string') {
            message.content = `${message.content}\n\n${IMAGE_ON_REMINDER}`;
            return true;
        }
        if (Array.isArray(message.content)) {
            message.content = [...(message.content as Part[]), { type: 'text', text: IMAGE_ON_REMINDER }];
            return true;
        }
        return false;
    }
    return false;
}
