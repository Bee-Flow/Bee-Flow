// "Show me the file": the server's show_file tool sends a `file` event whose card says `source: 'show_file'` and names
// the file and the version to show. That is no new file and no new version: the chat shell opens its panel beside
// the chat on it (the `beeflow:open-file-side` event, as a card's Open does), and the answer gets no extra card.
// The person asked for it, so it may take the place of another panel; the focus stays where they are typing.

/** The event the chat shell listens to for a file to show beside the chat (sideFileEvents.ts uses the same). */
export const OPEN_FILE_SIDE_EVENT = 'beeflow:open-file-side';

const SHOW_FILE_SOURCE = 'show_file';

interface ShowFileCard {
    source?: unknown;
    name?: unknown;
    version?: unknown;
    officeOf?: { name?: unknown; version?: unknown } | null;
}

/** Whether a file card only asks to show a file (show_file), rather than being a file of the answer. */
export const isShowFileCard = (card: unknown): boolean => (card as ShowFileCard | null)?.source === SHOW_FILE_SOURCE;

/** The file and version a show_file card names, or null when it names none. */
export function showFileTarget(card: unknown): { name: string; version: number | null } | null {
    if (!isShowFileCard(card)) return null;
    const c = card as ShowFileCard;
    const name = typeof c.officeOf?.name === 'string' && c.officeOf.name ? c.officeOf.name : c.name;
    if (typeof name !== 'string' || !name) return null;
    const raw = typeof c.officeOf?.version === 'number' ? c.officeOf.version : c.version;
    return { name, version: typeof raw === 'number' && raw >= 1 ? raw : null };
}

/** Open the panel on what a show_file card names. True when the chat shell took it. */
export function showFileBeside(card: unknown): boolean {
    const target = showFileTarget(card);
    if (!target || typeof window === 'undefined') return false;
    const event = new CustomEvent(OPEN_FILE_SIDE_EVENT, { detail: { ...target, quiet: true }, cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
}
