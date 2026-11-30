// Newer / older meeting from the one that is open: the list's own order (newest first).
/** The meetings either side of the open one in the list (newest first); null when it is not in the list. */
export function neighboursOf(
    items: readonly { id: string; createdAt?: unknown }[],
    selectedId: string | null,
    select: (id: string) => void,
): { newer: (() => void) | null; older: (() => void) | null } | null {
    if (!selectedId) return null;
    const time = (m: { createdAt?: unknown }) => Date.parse(String(m.createdAt ?? '')) || 0;
    const ordered = [...items].sort((a, b) => time(b) - time(a));
    const at = ordered.findIndex((m) => m.id === selectedId);
    if (at < 0) return null;
    const newer = ordered[at - 1];
    const older = ordered[at + 1];
    return {
        newer: newer ? () => select(newer.id) : null,
        older: older ? () => select(older.id) : null,
    };
}
