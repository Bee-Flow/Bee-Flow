/**
 * The composer's Image switch, for the one message it is sending: the composer marks it right before it hands the
 * words to the chat engine, and the request that carries them takes it (turnRequest.ts), so the person's words go
 * out unchanged and the server is told separately (`createImage`). A mark that no request took within a few seconds
 * (the send was refused) is dropped, so it never lands on a later message.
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

/**
 * The request's field for it: `createImage: true` for the marked message, `false` for every other one. Off is said out
 * loud, so the server offers no image tool then: an image is only made when the switch was on.
 */
export function imageRequestField(now = Date.now()): { createImage: boolean } {
    return { createImage: takeImageRequest(now) };
}
