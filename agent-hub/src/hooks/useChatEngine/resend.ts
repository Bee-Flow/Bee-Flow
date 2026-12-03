/**
 * Sending a user message again: a retry (regenerate the answer) or an edit. The conversation is cut before
 * that user message, and the message itself goes along to the send (useChatEngine `resentRef`), so what it
 * was first sent with (a selection in the file panel) goes again: `directMode.getExtraPayload(resent)`.
 */
import type { ChatMessage } from './types';

export interface ResendPlan {
    /** The user message sent again. */
    userMsg: ChatMessage;
    /** The conversation before it. */
    truncated: ChatMessage[];
}

const visible = (messages: ChatMessage[]): ChatMessage[] => messages.filter((m) => !m.parentId);

function planFor(messages: ChatMessage[], userMsg: ChatMessage | undefined): ResendPlan | null {
    if (!userMsg) return null;
    return { userMsg, truncated: messages.slice(0, messages.indexOf(userMsg)) };
}

/** Retry the answer at `index` (of the visible messages): the user message before it. */
export function retryPlan(messages: ChatMessage[], index: number): ResendPlan | null {
    const shown = visible(messages);
    if (shown[index]?.role !== 'assistant') return null;
    let at = index - 1;
    while (at >= 0 && shown[at]?.role !== 'user') at -= 1;
    return planFor(messages, shown[at]);
}

/** Edit the user message at `index` (of the visible messages). */
export function editPlan(messages: ChatMessage[], index: number): ResendPlan | null {
    const userMsg = visible(messages)[index];
    return userMsg?.role === 'user' ? planFor(messages, userMsg) : null;
}

/** The message marked for this send, taken (a later send is a new message). */
export function takeResent(ref: { current: ChatMessage | null }): ChatMessage | null {
    const resent = ref.current;
    ref.current = null;
    return resent;
}
