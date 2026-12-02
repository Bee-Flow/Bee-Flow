/**
 * The composer's Image switch, for the message being sent: the composer (or a regenerate) marks it right before it
 * hands the words to the chat engine, and the turn that carries them takes it (useChatEngine.sendMessage), so the
 * person's words go out unchanged and the server is told separately (`createImage`). A mark that no turn took within a
 * few seconds (the send was refused) is dropped, so it never lands on a later message.
 */
const FRESH_MS = 5000;

let markedAt: number | null = null;

/** The next message asks for an image. */
export function markImageRequest(now = Date.now()): void {
    markedAt = now;
}

/** Whether the message being sent now asks for an image; the mark is used up either way. */
export function takeImageRequest(now = Date.now()): boolean {
    const fresh = markedAt !== null && now - markedAt <= FRESH_MS;
    markedAt = null;
    return fresh;
}


/** How a regenerate or an edit is resent: `createImage` when the composer's Image switch is on at that moment. */
export interface ResendOptions {
    createImage?: boolean;
}

/**
 * A regenerate or an edit asks for an image when the message it resends did (it was sent with Image on), or when the
 * switch is on at that moment: the pill tells the truth about every send, not only the typed one.
 */
export function markResendImage(message: { createImage?: boolean }, options?: ResendOptions, now = Date.now()): void {
    if (message.createImage === true || options?.createImage === true) markImageRequest(now);
}
