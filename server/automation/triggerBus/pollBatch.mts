/**
 * Each provider speaks its own cursor format. Stage that cursor in the
 * current call and expose only the two operations the pollers need. No
 * provider request runs inside a database transaction. A throw drops all
 * staged writes. Simultaneous polls must never share this object.
 */
type Source = { id: string; lastCursor?: string | null };
type Read = (id: string) => Promise<{ lastCursor?: string | null } | null>;

export function stagePoll(sub: Source, read: Read) {
    let cursor = sub.lastCursor ?? null;
    const store = {
        getSubscription: read,
        async updateSubscription(id: string, patch: { lastCursor: string | null }) {
            if (sub.id !== id || Object.keys(patch).length !== 1 ||
                (patch.lastCursor !== null && typeof patch.lastCursor !== 'string')) {
                throw new Error('Invalid cursor update');
            }
            cursor = patch.lastCursor;
            return true;
        },
    };
    return { store, cursor: () => cursor };
}
