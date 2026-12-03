/**
 * The chat's trust row for page pictures, next to the "picture not checked" row of an uploaded
 * picture (core/agentRuntime/attachmentScanGate.js uncheckedImageRow): which pages of which file
 * went to the AI as pictures, and how many values the Privacy Shield covered on them.
 *
 *   pagesShownRow(shield, filename, { shown, covered, notShown })
 *       null when the shield is off (pictures go as they are, as an uploaded picture does);
 *       otherwise a scan-summary-shaped row with reason "pages_covered".
 *
 * The row goes to the client in its own event, FILE_PICTURES_EVENT ({ rows: [row] }), so a client
 * that does not know it yet shows nothing rather than an "incomplete scan" warning.
 * Texts: i18n namespace "file_pictures" (pages_covered, pages_covered_one, pages_covered_line,
 * pages_covered_tooltip, pages_not_shown_line).
 */
import type { ShieldState } from './shieldDeps.mts';

export const PAGES_COVERED = 'pages_covered';
export const FILE_PICTURES_EVENT = 'file_pictures';

export interface PagesShownRow {
    filename: string;
    action: 'pass';
    reason: typeof PAGES_COVERED;
    /** Distinct values covered on the pages shown. */
    count: number;
    mentions: number;
    byCategory: Record<string, number>;
    pages: Record<string, unknown>;
    pagesShown: number[];
    pagesNotShown: number;
}

export function pagesShownRow(state: ShieldState, filename: string, p: { shown: number[]; covered: number; notShown: number }): PagesShownRow | null {
    if (!state.on || (!p.shown.length && !p.notShown)) return null;
    return {
        filename, action: 'pass', reason: PAGES_COVERED, count: p.covered, mentions: p.covered, byCategory: {}, pages: {},
        pagesShown: [...p.shown], pagesNotShown: p.notShown,
    };
}

/**
 * Keeps the rows of a `file_pictures` event with the turn's attachment rows, so the stored answer
 * carries them (usecases/ai/directChat/finalizeRows.js puts those rows in its tokenisationInfo) and
 * the trust row is there again after a reload. Any other event is left alone.
 */
export function keepPageRows(turn: { _turnAttachmentSummaries?: unknown[] | null }, event: string, data: unknown): void {
    if (event !== FILE_PICTURES_EVENT) return;
    const rows = (data && typeof data === 'object' ? (data as { rows?: unknown }).rows : null);
    const pageRows = Array.isArray(rows) ? rows.filter((r) => !!r && typeof r === 'object' && (r as { reason?: unknown }).reason === PAGES_COVERED) : [];
    if (!pageRows.length) return;
    turn._turnAttachmentSummaries = [...(Array.isArray(turn._turnAttachmentSummaries) ? turn._turnAttachmentSummaries : []), ...pageRows];
}
