/**
 * The answers of an `ask_user` card (components/chat/askForm) on their way into a send of useChatEngine.
 */
import type { ChatMessage } from './types';

/** An `ask_user` card's reply: the words the AI reads, the answers the chat draws. */
export interface FormReply {
    text: string;
    formAnswers: object;
}

/**
 * The answers of an ask_user card this send carries: the ones answerForm put ready (used up), or those of the message
 * a retry sends again with the same words (an edit is new words, so not).
 */
export function takeFormAnswers(ref: { current: Record<string, unknown> | null }, resent: ChatMessage | null, text: string): Record<string, unknown> | null {
    const ready = ref.current;
    ref.current = null;
    if (ready) return ready;
    return resent && resent.content === text && resent.formAnswers ? resent.formAnswers : null;
}
