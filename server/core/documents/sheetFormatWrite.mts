/**
 * Number formats set by the chat on a spreadsheet document (document_write's `numberFormats`,
 * integrations/sheetDocumentTools.js): read and checked, then saved into
 * `settings.sheet.formats[tabId]` (shared/expr/sheetFormat.mjs) on the latest version of the
 * document, like the charts (core/documents/sheetChartSpec.js addCharts).
 */
import { createRequire } from 'node:module';
import {
    cleanSheetFormat, cleanTabFormats, MAX_FORMAT_RANGES, parseFormatRange, SHEET_FORMAT_TYPES, withRangeFormat,
    type SheetFormat, type SheetFormatEntry,
} from '../../shared/expr/sheetFormat.mjs';

const nodeRequire = createRequire(import.meta.url);

/** Changes one call may make. */
export const MAX_FORMAT_CHANGES = 100;
const ROWS = 2000;

export interface FormatChange { range: string; format: SheetFormat | null }

type Fail = { error: string };

const isLetter = (s: string): boolean => s.length === 1 && s >= 'A' && s <= 'Z';

/** "C" and "C:D" mean whole columns (rows 1 to 2000); anything else is taken as it is. */
function wholeColumns(text: string): string {
    const parts = text.trim().toUpperCase().split(':');
    if (parts.length === 1 && isLetter(parts[0] as string)) return `${parts[0]}1:${parts[0]}${ROWS}`;
    if (parts.length === 2 && isLetter(parts[0] as string) && isLetter(parts[1] as string)) return `${parts[0]}1:${parts[1]}${ROWS}`;
    return text;
}

/**
 * The `numberFormats` argument, checked: [{ range, type, decimals?, currency?, negativeRed?, grouping? }],
 * type "none" clears. An error names the item that is wrong.
 */
export function formatChangesFrom(raw: unknown): FormatChange[] | Fail {
    if (!Array.isArray(raw)) return { error: 'numberFormats must be a list: [{ range: "C2:C40", type: "percent", decimals: 2 }].' };
    if (raw.length > MAX_FORMAT_CHANGES) return { error: `At most ${MAX_FORMAT_CHANGES} numberFormats per call.` };
    const out: FormatChange[] = [];
    for (const [i, item] of raw.entries()) {
        const where = `numberFormats[${i}]`;
        const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        if (typeof r.range !== 'string') return { error: `${where}: range is a cell range like "C2:C40" or a column like "C".` };
        const range = wholeColumns(r.range);
        if (!parseFormatRange(range)) return { error: `${where}: "${r.range}" is not a range of this sheet: columns A to Z, rows 1 to ${ROWS}.` };
        if (r.type === 'none' || r.type === null) { out.push({ range, format: null }); continue; }
        const format = cleanSheetFormat(r);
        if (!format) return { error: `${where}: type must be one of ${SHEET_FORMAT_TYPES.join(', ')}, or "none" to clear.` };
        out.push({ range, format });
    }
    return out;
}

/** The tab's list with the changes applied, or an error for a bad range or a list that grew too long. */
export function applyFormatChanges(current: unknown, changes: FormatChange[]): SheetFormatEntry[] | Fail {
    let list = cleanTabFormats(current);
    for (const change of changes) {
        const next = withRangeFormat(list, change.range, change.format);
        if (!next) return { error: `"${change.range}" is not a range of this sheet: columns A to Z, rows 1 to ${ROWS}.` };
        list = next;
    }
    if (list.length > MAX_FORMAT_RANGES) return { error: `A tab holds at most ${MAX_FORMAT_RANGES} formatted ranges; use larger ranges.` };
    return list;
}

interface SheetDoc { id: string; userId: string; versionId?: string; settings?: { sheet?: { formats?: Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown> }
interface Documents {
    getDocument(id: string, userId: string): Promise<SheetDoc | null>;
    updateDocument(id: string, userId: string, update: Record<string, unknown>): Promise<unknown>;
}

/** Save the changes on `tabId`, on the latest version of the document. */
export async function saveFormats(
    doc: SheetDoc, tabId: string, changes: FormatChange[], deps: { documents?: Documents; actorUserId?: string } = {},
): Promise<{ saved: number } | Fail> {
    const documents = deps.documents || (nodeRequire('../../stores/documentStore') as Documents);
    const actor = deps.actorUserId || doc.userId;
    const latest = (await documents.getDocument(doc.id, actor)) || doc;
    const sheet = latest.settings?.sheet || {};
    const list = applyFormatChanges(sheet.formats?.[tabId], changes);
    if ('error' in list) return list;
    try {
        const updated = await documents.updateDocument(doc.id, actor, {
            settings: { ...latest.settings, sheet: { ...sheet, formats: { ...(sheet.formats || {}), [tabId]: list } } },
            expectedVersionId: latest.versionId,
        });
        if (!updated) return { error: 'The spreadsheet was not found.' };
    } catch (e) {
        const err = e as { status?: unknown; message?: string } | null;
        if (err && Number(err.status) >= 400 && Number(err.status) < 500) return { error: String(err.message) };
        throw e;
    }
    return { saved: changes.length };
}
