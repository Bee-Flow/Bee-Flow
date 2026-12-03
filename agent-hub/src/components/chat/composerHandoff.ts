// What another page hands to the chat it opens: files for the new chat's composer (Documents' "Upload a file").
// They are parked here just before the app goes to the chat, and the composer takes them once, when it mounts.
// Nothing is stored: a reload forgets them.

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
