// "Edit" in Documents opens the chat it opened before for the same file or document while that chat is still in use:
// the rule both kinds share (pages/documents/overview/askBee.ts for Office files and pictures, documentHandoff.ts for
// Bee Flow documents).

/** How long a chat Edit opened stays the one Edit opens again, counted from its newest message. */
export const EDIT_CHAT_REUSE_MS = 8 * 60 * 60 * 1000;

/** Whether the newest of these chat rows (by their `timestamp`) is within EDIT_CHAT_REUSE_MS of `now`. */
export function usedRecently(rows: readonly unknown[], now: number): boolean {
    const times = rows
        .map((r) => (r as { timestamp?: unknown } | null)?.timestamp)
        .map((t) => (typeof t === 'string' ? Date.parse(t) : 0))
        .filter(Number.isFinite);
    const newestAt = Math.max(0, ...times);
    return newestAt > 0 && now - newestAt <= EDIT_CHAT_REUSE_MS;
}
