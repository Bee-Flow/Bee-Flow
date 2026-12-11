// "The stored draft of this app changed outside this editor" (a pending change the owner
// confirmed): the screen-by-screen save takes it in at once instead of at its next save.

const EVENT = 'studio-app-draft-changed';

export function announceDraftChanged(appId: string): void {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { appId } }));
}

/** Call `fn` when the draft of this app changed; returns the unsubscribe. */
export function onDraftChanged(appId: string, fn: () => void): () => void {
    const listener = (e: Event) => {
        if ((e as CustomEvent<{ appId?: string }>).detail?.appId === appId) fn();
    };
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
}
