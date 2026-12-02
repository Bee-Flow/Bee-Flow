// The trust rows of page pictures: pages of a file the AI saw as pictures, with the values Privacy
// Shield covered on them (server core/documents/pagePictures/trustRow.mts, reason "pages_covered").
// Live they arrive in the `file_pictures` event and sit on the user message; the stored answer
// keeps them in its tokenisationInfo.attachments, so after a reload they are read from there.

export const PAGES_COVERED = 'pages_covered';

export interface FilePicturesRow {
    filename: string;
    /** Distinct values covered on the pages shown. */
    count: number;
    pagesShown: number[];
    pagesNotShown: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const whole = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

/** Whether a row (as the server sends and stores it) is a page-picture row. */
export const isPageRow = (r: unknown): r is Record<string, unknown> => isRecord(r) && r.reason === PAGES_COVERED && typeof r.filename === 'string';

/** The page-picture rows among rows of any shape (other attachment rows are left out). */
export function filePictureRowsOf(rows: unknown): FilePicturesRow[] {
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r) => {
        if (!isPageRow(r)) return [];
        const pages = Array.isArray(r.pagesShown) ? r.pagesShown.filter((p): p is number => Number.isInteger(p) && (p as number) > 0) : [];
        return [{ filename: String(r.filename), count: whole(r.count), pagesShown: pages, pagesNotShown: whole(r.pagesNotShown) }];
    });
}

interface MessageLike { role?: string; filePictureRows?: unknown; tokenisationInfo?: unknown }

/**
 * The rows of the turn a user message starts: its own (live), else the ones its answer stored (the
 * next assistant message before the next user message).
 */
export function turnFilePictureRows(messages: readonly MessageLike[], idx: number): FilePicturesRow[] {
    const own = filePictureRowsOf(messages[idx]?.filePictureRows);
    if (own.length) return own;
    for (let i = idx + 1; i < messages.length; i += 1) {
        const m = messages[i];
        if (m?.role === 'user') break;
        if (m?.role !== 'assistant') continue;
        const info = isRecord(m.tokenisationInfo) ? m.tokenisationInfo : null;
        const stored = filePictureRowsOf(info?.attachments);
        if (stored.length) return stored;
    }
    return [];
}

/** "1, 2" or "1–3" for the pages of a row. */
export function pagesText(pages: readonly number[]): string {
    const sorted = [...new Set(pages)].sort((a, b) => a - b);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (first === undefined || last === undefined) return '';
    const consecutive = sorted.every((p, i) => p === first + i);
    return consecutive && sorted.length > 2 ? `${first}–${last}` : sorted.join(', ');
}
