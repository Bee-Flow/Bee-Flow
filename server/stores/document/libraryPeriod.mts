/**
 * The period of the library list (`updatedAfter`, an ISO time): only the rows that changed at or after that moment,
 * documents, files and notebooks alike, wrapped around both halves of the list. Without a valid time, all of them.
 */
export function sinceSql(from: string, updatedAfter: unknown, bind: (value: unknown) => string): string {
    const at = typeof updatedAfter === 'string' ? Date.parse(updatedAfter) : NaN;
    if (!Number.isFinite(at)) return from;
    return `SELECT * FROM (${from}) p WHERE p.updated_at >= ${bind(new Date(at).toISOString())}::timestamptz`;
}
