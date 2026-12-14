/**
 * History sorts by started_at DESC NULLS LAST, id DESC. Retain the exact
 * PostgreSQL microseconds across page boundaries, including the transition
 * to undated legacy rows. A malformed cursor restarts from the first page.
 */
type Time = string | null;
type Boundary = { id: string; startedAt: Time };
type Source = { id: string; started_at: Date | Time; started_at_cursor?: Time };

export function encodeRunCursor(row: Source | null): string | null {
    if (!row?.id || row.started_at === undefined) return null;
    const s = row.started_at === null ? null : row.started_at_cursor || new Date(row.started_at).toISOString();
    return Buffer.from(JSON.stringify({ s, i: row.id }), 'utf8').toString('base64url');
}

function validTime(value: unknown): value is Time {
    if (value === null) return true;
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(?:\d{3})?Z$/.test(value)) return false;
    // JS normalizes e.g. 30 February, which Postgres would reject.
    const parsed = new Date(value);
    return !value.startsWith('0000') && Number.isFinite(parsed.getTime())
        && parsed.toISOString().slice(0, 23) === value.slice(0, 23);
}

export function decodeRunCursor(cursor: unknown): Boundary | null {
    if (typeof cursor !== 'string' || cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
    let raw: unknown;
    try {
        raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
        return null; // Query text is untrusted. A bad cursor is a normal empty selection.
    }
    if (!raw || typeof raw !== 'object' || !('i' in raw && 's' in raw)) return null;
    if (typeof raw.i !== 'string' || !raw.i || raw.i.includes('\u0000') || !validTime(raw.s)) return null;
    return { startedAt: raw.s, id: raw.i };
}
