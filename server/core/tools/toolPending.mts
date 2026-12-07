/**
 * "The model is writing a tool call": one small event per call, sent on the first piece of its arguments.
 *
 * A provider streams a call's arguments piece by piece (`tool_args_delta`, the arguments so far). Until the call is
 * whole nothing runs, so the chat has no step to show; for a document or a large edit that is many seconds. This
 * announces the call by NAME only, once: the arguments are not checked yet (the privacy and offered-tool gates run on
 * the whole call), so nothing of them leaves here, and a name the model was not offered this turn is never announced.
 *
 * A delta carries no call id. A new call is read off the stream: another name, or arguments shorter than the last
 * ones seen (a new accumulation). Two calls the rule reads as one only cost the second its early row.
 */

export interface PendingAnnouncer {
    /** A piece of a call's arguments arrived: `partial` is everything written so far. */
    onArgsDelta(name: unknown, partial: unknown): void;
    /** The call is whole (or the stream starts again): the next delta is a new call. */
    callEnded(): void;
    /** The call the model was writing turned out unusable: its row goes. */
    callInvalid(name: unknown): void;
}

type Send = (event: string, data: Record<string, unknown>) => void;

export function createPendingAnnouncer(send: Send, isOffered: (name: string) => boolean): PendingAnnouncer {
    let lastName = '';
    let lastLength = 0;
    const announced = new Set<string>();
    const forget = () => { lastName = ''; lastLength = 0; };
    return {
        onArgsDelta(name, partial) {
            if (typeof name !== 'string' || !name) return;
            const length = typeof partial === 'string' ? partial.length : 0;
            const sameCall = name === lastName && length >= lastLength;
            lastName = name;
            lastLength = length;
            if (sameCall || !isOffered(name)) return;
            announced.add(name);
            send('tool_pending', { name });
        },
        callEnded: forget,
        callInvalid(name) {
            forget();
            if (typeof name !== 'string' || !announced.delete(name)) return;
            send('tool_pending_clear', { name });
        },
    };
}
