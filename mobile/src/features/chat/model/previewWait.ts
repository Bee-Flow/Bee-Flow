/** How long to wait before asking for a rendition again (the web's api/queries/filePreviews.ts nextPreviewWait). */

const FIRST_WAIT_MS = 500;
const MAX_WAIT_MS = 3000;
const WAIT_GROWTH = 1.6;

/** Half a second, growing with each try, never above three seconds; a server that asks for less gets less. */
export function nextPreviewWait(tries: number, serverHint: number): number {
    const grown = FIRST_WAIT_MS * WAIT_GROWTH ** Math.max(0, tries - 1);
    return Math.round(Math.min(MAX_WAIT_MS, serverHint, grown));
}
