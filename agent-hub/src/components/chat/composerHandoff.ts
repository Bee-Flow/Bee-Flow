// What another page hands to the chat it opens: files for the new chat's composer (Documents' "Upload a file", or
// "Ask Bee" about a file that has no chat of its own), or a file of an existing chat to show on the right ("Ask Bee"
// about a file from that chat). They are parked here just before the app goes to the chat, and the chat takes them
// once: the composer when it mounts, the file panel when that chat is on screen. Nothing is stored: a reload
// forgets them.

let parkedFiles: File[] | null = null;

/** Hand these files to the composer of the chat that opens next. */
export function parkComposerFiles(files: readonly File[]): void {
    parkedFiles = files.length ? [...files] : null;
}

/** The files handed over, once; null when there are none. */
export function takeComposerFiles(): File[] | null {
    const files = parkedFiles;
    parkedFiles = null;
    return files;
}

/** A file to show on the right once the chat it belongs to is on screen. */
export interface ParkedFileOpen { conversationId: string; name: string; version: number | null }

let parkedOpen: ParkedFileOpen | null = null;

/** Show this file (at this version) beside its chat once that chat opens. */
export function parkFileOpen(open: ParkedFileOpen): void {
    parkedOpen = open;
}

/** The file to show beside this chat, once; null when none was handed over for it. */
export function takeFileOpen(conversationId: string | null): ParkedFileOpen | null {
    if (!parkedOpen || !conversationId || parkedOpen.conversationId !== conversationId) return null;
    const open = parkedOpen;
    parkedOpen = null;
    return open;
}
