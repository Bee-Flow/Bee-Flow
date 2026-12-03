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

interface CardMessage { id?: unknown; files?: unknown }

const urlOf = (card: unknown): string | undefined => {
    const url = (card as { url?: unknown } | null)?.url;
    return typeof url === 'string' ? url : undefined;
};

/**
 * The messages with a file card of the answer `activeId` added. `replaces` (a card's address) takes that card out
 * wherever it is: a file built again in the same turn, or a change taken back (undo_file_change), after which the
 * version before is the newest again and the panel beside the chat shows it. A card that is already in the
 * conversation (the version before, sent again) is not drawn twice.
 */
export function withFileCard<M extends CardMessage>(messages: readonly M[], activeId: unknown, card: { url?: unknown }, replaces?: string): M[] {
    const gone = (f: unknown) => !!replaces && urlOf(f) === replaces;
    const pruned = replaces ? messages.map((m) => (Array.isArray(m.files) && m.files.some(gone) ? { ...m, files: m.files.filter((f) => !gone(f)) } : m)) : [...messages];
    const url = urlOf(card);
    const there = !!url && pruned.some((m) => Array.isArray(m.files) && m.files.some((f) => urlOf(f) === url));
    if (there && replaces) return pruned;
    return pruned.map((m) => (m.id === activeId ? { ...m, files: [...(Array.isArray(m.files) ? m.files : []).filter((f) => !url || urlOf(f) !== url), card] } : m));
}
