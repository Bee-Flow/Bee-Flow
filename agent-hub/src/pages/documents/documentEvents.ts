// A document changed somewhere else on the page. Two kinds: its content (the assistant edited it in a chat; the open
// editor reads it again), and where it lives (moved into or out of a project): the open document is then loaded
// afresh, because a project's page is edited live and one's own is not (DocumentEditor).

const UPDATED = 'beeflow:document-updated';
const MOVED = 'beeflow:document-moved';

export function announceUpdated(documentId: string): void {
    window.dispatchEvent(new CustomEvent(UPDATED, { detail: { documentId } }));
}

export function announceMoved(documentId: string): void {
    window.dispatchEvent(new CustomEvent(MOVED, { detail: { documentId } }));
}

/** Calls back when this document moved; returns how to stop listening. */
export function onDocumentMoved(documentId: string, callback: () => void): () => void {
    const listen = (e: Event) => { if ((e as CustomEvent).detail?.documentId === documentId) callback(); };
    window.addEventListener(MOVED, listen);
    return () => window.removeEventListener(MOVED, listen);
}
