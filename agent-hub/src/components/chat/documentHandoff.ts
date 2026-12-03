// A Bee Flow document handed to a new regular chat from another page ("Edit" in Documents): the chat opens and the
// document stands beside it, where the person says what should change and Bee makes it. Kept here until the chat's
// side panel takes it (on mount, or at once when it is already on screen).
import { openNewDirectChat } from '@/AgentHub/hubUrl';

let pending: string | null = null;
const HANDOFF_EVENT = 'beeflow:document-handoff';

/** Open a new regular chat with this document beside it. */
export function editDocumentInChat(documentId: string): void {
    pending = documentId;
    openNewDirectChat();
    window.dispatchEvent(new Event(HANDOFF_EVENT));
}

/** The document waiting for the chat's side panel, taken once. */
export function takeDocumentHandoff(): string | null {
    const taken = pending;
    pending = null;
    return taken;
}

/** The chat's side panel takes a handed document now and whenever one arrives, until the returned stop is called. */
export function onDocumentHandoff(open: (documentId: string) => void): () => void {
    const claim = () => {
        const id = takeDocumentHandoff();
        if (id) open(id);
    };
    claim();
    window.addEventListener(HANDOFF_EVENT, claim);
    return () => window.removeEventListener(HANDOFF_EVENT, claim);
}
