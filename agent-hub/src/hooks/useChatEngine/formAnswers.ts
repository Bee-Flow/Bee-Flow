/**
 * The reply of a card under an answer on its way into a send of useChatEngine: the answers of an `ask_user` card
 * (components/chat/askForm) or the action of an A2UI surface's button (components/chat/a2ui).
 */
import type { ChatMessage } from './types';

/** A card's reply: the words the AI reads, and what the chat draws in the person's message instead. */
export interface FormReply {
    text: string;
    formAnswers?: object;
    a2uiAction?: object;
}

type CardRef = { current: Record<string, unknown> | null };

/**
 * What this send carries for a card: what answerForm put ready (used up), or what the message a retry sends again
 * with the same words carried (an edit is new words, so not).
 */
function takeCardField(ref: CardRef, resent: ChatMessage | null, text: string, key: 'formAnswers' | 'a2uiAction'): Record<string, unknown> | null {
    const ready = ref.current;
    ref.current = null;
    if (ready) return ready;
    return resent && resent.content === text && resent[key] ? resent[key] : null;
}

export function takeFormAnswers(ref: CardRef, resent: ChatMessage | null, text: string): Record<string, unknown> | null {
    return takeCardField(ref, resent, text, 'formAnswers');
}

export function takeA2uiAction(ref: CardRef, resent: ChatMessage | null, text: string): Record<string, unknown> | null {
    return takeCardField(ref, resent, text, 'a2uiAction');
}
