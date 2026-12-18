/**
 * Receipts for what was supplied to the model. Never infer whether a model
 * understood a page. An unknown page count stays null, and an unreadable
 * file is different from a readable file with no matching content.
 */
import { createHash } from 'node:crypto';
import type { WebReport } from './aiWebEvidence.mts';

type Obj = Record<string, unknown>;
type DocumentReceipt = {
    sourceId: string; fileId: string | null; index: number;
    status: 'read' | 'partial' | 'skipped' | 'unreadable'; reasons: string[];
    characters: number; omittedCharacters: number; images: number;
    range?: { start: number; end: number }; pageNumbers?: number[]; nextPage?: number | null; fingerprint?: string;
    pages: number | null; totalPages: number | null; nativeBytes: number;
};
type ContextReceipt = {
    sourceId: string; rowSourceIds: string[]; selectedRows: number; includedRows: number; omittedRows: number;
    characters: number; omittedCharacters: number; atRowLimit: boolean;
    status: 'empty' | 'included' | 'partial' | 'skipped';
};
type Receipt = { rowsTruncated?: boolean; documents: DocumentReceipt[]; contexts: ContextReceipt[]; web: WebReport; fileRowsAtLimit?: boolean; fileReadFailed?: boolean };
type Report = { sources?: Receipt };
type Extraction = { kind: string; text?: string; images?: unknown[]; meta?: Obj };
type Counts = { chars: number; images: number; nativeBytes: number; nativeOmitted: boolean };
const tracked = new WeakMap<object, DocumentReceipt>();

export function sourceReport(): Receipt {
    return { documents: [], contexts: [], web: { status: 'disabled', calls: [], citations: [], rejectedCitations: 0 } };
}

const keyOf = (d: Obj) => d.kind === 'mailbox_attachment' && d.attachmentId ? d.attachmentId : d.fileId || d.id;
const identifier = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v) ? v : null;
export const sourceId = (kind: string, value: unknown) =>
    kind + '_' + createHash('sha256').update(String(value)).digest('hex').slice(0, 20);

export function rowSource(row: unknown): string {
    return sourceId('row', (row as Obj | null)?.id ?? JSON.stringify(row));
}

export function documentId(d: Obj): string {
    return sourceId('doc', keyOf(d) || d.text || '');
}

/** One row per selection, including identical names and pointers that could not be redeemed. */
function makeReceipt(d: Obj, index: number): DocumentReceipt {
    return {
        sourceId: documentId(d), fileId: identifier(keyOf(d)), index,
        status: 'skipped', reasons: [], characters: 0, omittedCharacters: 0, images: 0, pages: null, totalPages: null, nativeBytes: 0,
    };
}

export function recordSelection(report: Report, d: Obj, redeemed: Obj | null) {
    if (!report.sources) return redeemed;
    const receipt = makeReceipt(d, report.sources.documents.length);
    report.sources.documents.push(receipt);
    if (!redeemed) {
        receipt.status = 'unreadable';
        receipt.reasons.push('file_unavailable');
        return null;
    }
    const selected = { ...redeemed };
    tracked.set(selected, receipt);
    return selected;
}

export function receiptFor(report: Report, d: Obj): DocumentReceipt | undefined {
    if (!report.sources) return undefined;
    const selection = tracked.get(d);
    if (selection) return selection;
    const receipt = makeReceipt(d, report.sources.documents.length);
    report.sources.documents.push(receipt);
    return receipt;
}

export function omitDocument(receipt: DocumentReceipt | undefined, reason: string, unreadable = false): void {
    if (!receipt) return;
    receipt.status = unreadable ? 'unreadable' : 'skipped';
    receipt.reasons.push(reason);
}

/** Count complete, nonempty PDF text pages within the actual prefix, including the separators used by pdfExtractor. */
function textPages(meta: Obj, characters: number): number | null {
    if (!Array.isArray(meta.pageCharCounts)) return null;
    let pages = 0;
    let used = 0;
    for (const n of meta.pageCharCounts) {
        if (!Number.isSafeInteger(n) || n <= 0) continue;
        used += n + (pages ? 2 : 0);
        if (used > characters) break;
        pages++;
    }
    return pages;
}

function pagesOf(result: Extraction, counts: Counts): number | null {
    const meta = result.meta ?? {};
    if (result.kind === 'images') return typeof meta.renderedPages === 'number' ? Math.min(meta.renderedPages, counts.images) : null;
    return result.kind === 'text' && meta.totalChars === result.text?.length ? textPages(meta, counts.chars) : null;
}

function reasonsOf(receipt: DocumentReceipt, result: Extraction, counts: Counts) {
    if (receipt.omittedCharacters) receipt.reasons.push('text_limit');
    if (result.meta?.truncated || counts.images < (result.images?.length ?? 0)) receipt.reasons.push('page_limit');
    // A dense text layer on other pages can mask a scanned page. A native
    // PDF covers it, a text-only request does not. Never claim that it did.
    if (!counts.nativeBytes && result.kind === 'text' && receipt.totalPages && receipt.pages !== null &&
        receipt.pages < receipt.totalPages && !receipt.omittedCharacters) receipt.reasons.push('missing_text_pages');
    if (counts.nativeOmitted) receipt.reasons.push('native_byte_limit');
}

export function recordDocument(receipt: DocumentReceipt | undefined, result: Extraction, counts: Counts) {
    if (!receipt) return;
    if (result.kind === 'failed' || !(result.text?.trim() || counts.images || counts.nativeBytes)) {
        omitDocument(receipt, 'no_readable_content', true);
        return;
    }
    receipt.characters = counts.chars;
    receipt.omittedCharacters = Math.max(0, (result.text?.length ?? 0) - counts.chars);
    receipt.images = counts.images;
    receipt.nativeBytes = counts.nativeBytes;
    receipt.pages = pagesOf(result, counts);
    receipt.totalPages = typeof result.meta?.numPages === 'number' ? result.meta.numPages : null;
    reasonsOf(receipt, result, counts);
    receipt.status = receipt.reasons.length ? 'partial' : 'read';
}

function rowCount(value: unknown): number {
    if (Array.isArray(value)) return value.length;
    return value && typeof value === 'object'
        ? Object.values(value).reduce((sum: number, entry: unknown) => sum + (Array.isArray(entry) ? entry.length : 0), 0)
        : 0;
}

function included(text: string, original: unknown, tooLarge: boolean): number {
    if (!tooLarge) return rowCount(original);
    if (!text || typeof original !== 'object') return 0;
    try { return rowCount(JSON.parse(text)); } catch { return 0; }
}

function serializedSize(value: unknown) {
    const empty = value == null || value === '' || (Array.isArray(value) && !value.length);
    let chars = 0;
    try { chars = empty ? 0 : (typeof value === 'string' ? value : JSON.stringify(value)).length; } catch { /* skipped */ }
    return { chars, empty };
}

function contextStatus(text: string, empty: boolean, partial: boolean, unavailable?: boolean): ContextReceipt['status'] {
    if (unavailable) return 'skipped';
    if (empty) return 'empty';
    if (!text) return 'skipped';
    return partial ? 'partial' : 'included';
}

/** Counts come from the actual serialization, including the row-preserving shrinker. */
export function contextText(report: Report, id: string, value: unknown, text: string, selection: { atRowLimit?: boolean; unavailable?: boolean } = {}): string {
    if (!report.sources) return text;
    const { atRowLimit = false, unavailable } = selection;
    const selectedRows = rowCount(value);
    const { chars, empty } = serializedSize(value);
    const includedRows = included(text, value, chars > text.length || !text);
    const omittedRows = Math.max(0, selectedRows - includedRows);
    const rows = Array.isArray(value) ? value.slice(0, includedRows) : null;
    const retained = rows && omittedRows ? JSON.stringify(rows).length : text.length;
    const omittedCharacters = Math.max(0, chars - retained);
    const partial = !!omittedRows || !!omittedCharacters || atRowLimit;
    report.sources.contexts.push({
        sourceId: id, rowSourceIds: rows?.map(rowSource) ?? [], selectedRows, includedRows, omittedRows, characters: text.length, omittedCharacters, atRowLimit,
        status: contextStatus(text, empty, partial, unavailable),
    });
    return text ? '[' + id + ']\n' + text : text;
}

/** Opt in to a distinct envelope. Even a model field named sourceReport cannot forge a receipt. */
export function sourceOutput<T>(value: T, report: Report) {
    const sources = report.sources;
    if (!sources) return value;
    const documents = sources.documents;
    const partial = !!sources.rowsTruncated || !!sources.fileRowsAtLimit || !!sources.fileReadFailed ||
        documents.some((d) => d.status !== 'read') || sources.contexts.some((c) => c.status === 'partial' || c.status === 'skipped')
        || !!sources.web.reason || sources.web.status === 'not_executed' || !!sources.web.rejectedCitations
        || sources.web.calls.some((c) => c.status === 'excluded' || c.status === 'failed' || !!c.excludedSources);
    const count = (status: DocumentReceipt['status']) => documents.filter((d) => d.status === status).length;
    return { value, sourceReport: {
        ...sources, partial, modelCalled: value !== null, selected: documents.length, read: count('read'), partiallyRead: count('partial'),
        skipped: count('skipped'), unreadable: count('unreadable'),
    } };
}
