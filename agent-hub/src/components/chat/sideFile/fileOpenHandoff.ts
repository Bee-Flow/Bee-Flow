// A file another page asks to show beside a chat it opens ("Ask Bee" in Documents): parked here just before the app
// goes to that chat, and shown once the chat is on screen with its messages (AgentHub/sideFileTurn); while the chat
// loads it stays parked. Nothing is stored: a reload forgets it.

/** A file to show on the right once the chat it belongs to is on screen. */
export interface ParkedFileOpen {
    conversationId: string;
    name: string;
    version: number | null;
    /** A new, empty file ("New" → Word): the composer gets the focus and asks what it should become. */
    fresh?: { documentId: string };
}

let parkedOpen: ParkedFileOpen | null = null;
const PARKED_EVENT = 'beeflow:file-open-parked';

/** Show this file (at this version) beside its chat once that chat opens; a chat already on screen is told at once. */
export function parkFileOpen(open: ParkedFileOpen): void {
    parkedOpen = open;
    window.dispatchEvent(new Event(PARKED_EVENT));
}

/** Call `parked` whenever a file is parked, until the returned stop is called. */
export function onFileOpenParked(parked: () => void): () => void {
    window.addEventListener(PARKED_EVENT, parked);
    return () => window.removeEventListener(PARKED_EVENT, parked);
}

/** The file waiting for this chat, left parked; null when none was handed over for it. */
export function handedFileOpen(conversationId: string | null): ParkedFileOpen | null {
    return parkedOpen && conversationId && parkedOpen.conversationId === conversationId ? parkedOpen : null;
}

/** The file to show beside this chat, once; null when none was handed over for it. */
export function takeFileOpen(conversationId: string | null): ParkedFileOpen | null {
    if (!parkedOpen || !conversationId || parkedOpen.conversationId !== conversationId) return null;
    const open = parkedOpen;
    parkedOpen = null;
    return open;
}

/** The chats "Edit" in Documents made for a file, not yet spoken in (AgentHub/untouchedFileChats). */
const madeForFile = new Set<string>();

/** This chat was made for a file just now: left without a word, it goes. */
export function markMadeForFile(conversationId: string): void {
    madeForFile.add(conversationId);
}

/** Whether this chat was made for a file and is still waiting; taken once (it is not asked again). */
export function takeMadeForFile(conversationId: string | null): boolean {
    return !!conversationId && madeForFile.delete(conversationId);
}
