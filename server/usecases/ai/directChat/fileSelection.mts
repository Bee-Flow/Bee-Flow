/**
 * What the person selected in the file panel beside the chat, for this turn.
 *
 * The client sends `fileSelection: { name, version, items, pageCount? }`. An item is
 *   - a ref: "s2/7" a shape and "s4/bg" a whole slide (PowerPoint), "Sheet1!B2:D9" cells (Excel),
 *     "p:<id>" a paragraph (Word, kept by a resent message);
 *   - { ref, quote }: one paragraph of a slide's text shape, the line the person clicked (PowerPoint): the block
 *     says that paragraph alone is meant, and its chip keeps the first words;
 *   - { page, quote }: text selected on a page of a Word file or a PDF;
 *   - { page, area: [x, y, w, h] }: a rectangle dragged on a PDF page, fractions of the page.
 * The server
 *   - finds the file by name among the conversation's own files, this message's own attachments included
 *     (a file selected in the panel before it was sent), and takes its LATEST version
 *     (a selection made on an older version is resolved against the newest, which an edit writes);
 *   - builds the compact selection block from that version's bytes with the format's own worker job
 *     ('pptx.selection' shapes, 'xlsx.selection' cells, 'docx.selection' paragraphs; Word quotes are
 *     mapped to paragraphs first by a plain string match, ../../../core/documents/preview/
 *     selectionSources.mts); a PDF's quotes and areas are passed on as they are, with how a PDF is changed
 *     (../../../core/documents/pdfChangePath.mts);
 *     refs that name nothing there are dropped, with a note;
 *   - passes the block through the same Privacy Shield scan as a file's text (`scan`);
 *   - returns it for the per-turn (volatile) part of the prompt, with the rule that "this" means
 *     the selection, and the one-line stub plus refs the stored user message keeps (never the text,
 *     except the first words of a quote on a page, which its chip names).
 *
 * Dependencies are injected; the defaults read storage and run the worker jobs.
 */
import { createRequire } from 'node:module';
import { collectChatFiles, type ChatFile } from '../../../core/documents/chatFiles.mts';
import { latestVersionOf, officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../../../core/documents/officeFileRef.mts';
import { readOwnFile, type OfficeStorage } from '../../../core/documents/officeFileVersions.mts';
import { officeEditLimits } from '../../../core/documents/ooxml/limits.mts';
import { documentOfPdf, pdfChangePath } from '../../../core/documents/pdfChangePath.mts';
import { previewFormatOf } from '../../../core/documents/preview/previewSource.mts';
import type { DescribedSelection, QuoteSelectionInput } from '../../../core/documents/preview/selectionSources.mts';
import { pdfSelection, quoteGlance, selectionStub, type PdfItem } from './fileSelectionText.mts';
import { kindOf, parseSheetRef } from '../../../core/documents/ooxml/xlsx/sheetRef.mts';

export { selectionStub };
export type { DescribedSelection };

const nodeRequire = createRequire(import.meta.url);

export type FileSelectionItem = string | { ref: string; quote: string } | { page: number; quote: string } | { page: number; area: [number, number, number, number] };

export interface FileSelectionInput {
    name: string;
    version: number;
    items: FileSelectionItem[];
    /** Pages of the preview the selection was made on (places a quote that occurs more than once). */
    pageCount?: number | null;
}

/** What the stored user message keeps: the refs (the chips in the history) and a one-line stub. */
export interface StoredFileSelection {
    name: string;
    version: number;
    items: string[];
    /** Role per ref ("title", "picture", "slide", "cells", "paragraph", "quote", "area"), so a chip can say what it is. */
    roles: Record<string, string>;
    /** Per quote ref the first words of what was selected (as the Privacy Shield let them through), so its chip reads the same after a reload. */
    labels?: Record<string, string>;
    /** Per selected header cell the column under it ("Q3!F1" → "Q3!F1:F41"): the edit guard counts it as selected. */
    columns?: Record<string, string>;
    /** Per slide text box with a clicked line the paragraphs (from 1) that hold it: the edit guard holds an edit to them. */
    paragraphs?: Record<string, number[]>;
    stub: string;
}

export interface FileSelectionDeps {
    readBytes(key: string, userId: string): Promise<Buffer>;
    /** A presentation's shapes and slides ('pptx.selection'), with the paragraphs of the clicked lines (`quotes`). */
    describe(bytes: Buffer, refs: string[], file: string, quotes?: ReadonlyArray<{ ref: string; quote: string }>): Promise<DescribedSelection>;
    /** A workbook's cells. */
    describeCells(bytes: Buffer, refs: string[], file: string): Promise<DescribedSelection>;
    /** A Word document's selected text, mapped to its paragraphs. */
    describeQuotes(bytes: Buffer, input: QuoteSelectionInput, file: string): Promise<DescribedSelection>;
    /** The Privacy Shield scan of file text; `blocked` when the policy keeps it from the model. */
    scan(text: string, filename: string): Promise<{ text: string } | { blocked: true }>;
}

type Kind = 'slides' | 'cells' | 'words' | 'pdf';

const KIND_OF: Readonly<Record<string, Kind>> = Object.freeze({
    pptx: 'slides', pptm: 'slides', xlsx: 'cells', xlsm: 'cells', docx: 'words', docm: 'words', pdf: 'pdf',
});

const LOOKUP_OPENERS = ['welke formule ', 'wat is de formule ', 'wat staat er ', 'welke waarde ', 'which formula ', 'what formula ', 'what is the formula ', 'what is in ', 'what value '];

/** A short question about the literal value or formula of one selected cell needs only the file. */
export function isSelectedCellLookup(selection: FileSelectionInput | null | undefined, message: string): boolean {
    if (!selection || KIND_OF[selection.name.split('.').at(-1)?.toLowerCase() ?? ''] !== 'cells') return false;
    if (selection.items.length !== 1 || typeof selection.items[0] !== 'string') return false;
    const range = parseSheetRef(selection.items[0])?.range;
    const words = message.trim().toLowerCase();
    return !!range && kindOf(range) === 'cell' && words.length <= 120 && words.endsWith('?') && LOOKUP_OPENERS.some((start) => words.startsWith(start));
}

const INSTRUCTION = '\n\n## Selected in the file panel\n"This", "it" and a wish naming no place mean these items; change only these unless the person names something else (then say so). Act, then say in one line what you did.\n';

type ShapeQuote = { ref: string; quote: string };
const shapeQuotesOf = (items: readonly FileSelectionItem[]) => items.filter((i): i is ShapeQuote => typeof i === 'object' && 'ref' in i && typeof i.ref === 'string' && typeof i.quote === 'string' && i.quote.trim().length > 0);
const refsOf = (items: readonly FileSelectionItem[]) => [...items.filter((i): i is string => typeof i === 'string'), ...shapeQuotesOf(items).map((q) => q.ref)];
const quotesOf = (items: readonly FileSelectionItem[]) => items.filter((i): i is { page: number; quote: string } => typeof i === 'object' && 'page' in i && 'quote' in i);

const BLANKS = new Set([' ', '\t', '\n', '\r', '\u00a0']);

/** Text from the request as one line: runs of whitespace as one space, trimmed (plain string work, no pattern). */
function oneLine(text: string): string {
    let out = '';
    let gap = false;
    for (const c of text) {
        if (BLANKS.has(c)) { gap = out.length > 0; continue; }
        if (gap) out += ' ';
        gap = false;
        out += c;
    }
    return out;
}

/** Characters of a clicked paragraph the block quotes. */
const PARAGRAPH_CHARS = 300;

/**
 * One paragraph of a text shape picked (the line the person clicked): that paragraph alone is "this". Without it the
 * model read the whole shape as selected and rewrote its first paragraph.
 */
function paragraphLines(described: DescribedSelection, quotes: readonly ShapeQuote[]): DescribedSelection {
    const lines = quotes.filter((q) => described.known.includes(q.ref)).map((q) => {
        const text = oneLine(q.quote).slice(0, PARAGRAPH_CHARS).split('"').join("'");
        return `In ${q.ref} the person picked the paragraph that holds "${text}" (the line they clicked). "This" is that paragraph only: change it alone (office_edit replace_text {find: its text as the file has it, replace}); every other paragraph of ${q.ref} stays word for word.`;
    });
    return lines.length ? { ...described, text: [described.text, ...lines].join('\n') } : described;
}

function fileOf(input: FileSelectionInput, files: readonly ResolvedOfficeFile[]): ResolvedOfficeFile | null {
    const found = resolveOfficeFile({ name: input.name }, files);
    return 'file' in found ? found.file : null;
}

async function describeFor(kind: Kind, input: FileSelectionInput, read: () => Promise<Buffer>, file: string, deps: FileSelectionDeps): Promise<DescribedSelection | null> {
    if (kind === 'pdf') return pdfSelection(input.items as PdfItem[], file);
    if (kind === 'slides') {
        const refs = [...new Set(refsOf(input.items))];
        const quotes = shapeQuotesOf(input.items);
        return refs.length ? paragraphLines(await deps.describe(await read(), refs, file, quotes), quotes) : null;
    }
    if (kind === 'cells') {
        const refs = refsOf(input.items);
        return refs.length ? deps.describeCells(await read(), refs, file) : null;
    }
    const quotes = quotesOf(input.items);
    const refs = refsOf(input.items).filter((r) => r.startsWith('p:'));
    if (!quotes.length && !refs.length) return null;
    const pageCount = typeof input.pageCount === 'number' && input.pageCount > 0 ? input.pageCount : undefined;
    return deps.describeQuotes(await read(), { quotes, refs, ...(pageCount ? { pageCount } : {}) }, file);
}

/** Where the selected file is looked for: the conversation's earlier files, and this message's attachments as the turn kept them. */
export interface SelectionCtx {
    chatFiles: readonly ChatFile[] | null | undefined;
    userId: string;
    /** The sidecars this turn kept of its own attachments (a file selected in the panel before the message was sent). */
    uploads?: readonly unknown[] | null;
}

/** The conversation's file the selection names, and how it is read; null when it has none. */
function selectedFile(input: FileSelectionInput, ctx: SelectionCtx) {
    const current = ctx.uploads?.length ? collectChatFiles([{ attachments: [...ctx.uploads] }], ctx.userId, { trusted: true }) : [];
    const files = officeFilesOf([...(ctx.chatFiles ?? []), ...current], ctx.userId);
    const file = fileOf(input, files);
    if (!file || (file.kind !== 'office' && file.kind !== 'pdf')) return null;
    const kind = KIND_OF[file.format || previewFormatOf(file.name) || ''];
    return kind ? { file, kind, latest: Math.max(latestVersionOf(files, file.name), file.version) } : null;
}

/** The notes, then the selection as the Privacy Shield lets it through. */
async function blockOf(described: DescribedSelection, input: FileSelectionInput, latest: number, name: string, scan: FileSelectionDeps['scan']): Promise<string> {
    const notes: string[] = [];
    if (input.version && input.version < latest) notes.push(`Made on v${input.version}; read from v${latest}.`);
    if (described.unknown.length) notes.push(`Not in v${latest}, left out: ${described.unknown.join(', ')}.`);
    notes.push(...(described.notes ?? []));
    let body = 'None of the selected items exists in the latest version; ask the person to select again.';
    if (described.known.length) {
        const scanned = await scan(described.text, name);
        body = 'blocked' in scanned ? 'What the selected items contain is withheld by the privacy policy; work with their refs only.' : scanned.text;
    }
    return `${INSTRUCTION}${[...notes, body].join('\n')}`;
}

/** The quotes by the ref the stored message keeps for them: a PDF numbers every item, a Word file its quotes. */
function quotesByRef(kind: Kind, items: readonly FileSelectionItem[]): Array<[string, string]> {
    if (kind === 'pdf') return items.flatMap((item, i): Array<[string, string]> => (typeof item === 'object' && 'page' in item && 'quote' in item ? [[`page:${item.page}/quote:${i + 1}`, item.quote]] : []));
    return quotesOf(items).map((q, i): [string, string] => [`page:${q.page}/quote:${i + 1}`, q.quote]);
}

/**
 * The quote whose first words a stored ref's chip shows: a quote that sits in no paragraph by its own ref, and a Word
 * paragraph by the selected text it was found from (its chip named those words when it was sent).
 */
function labelledQuotes(kind: Kind, input: FileSelectionInput, described: DescribedSelection): Array<[string, string]> {
    if (kind === 'slides') return shapeQuotesOf(input.items).filter((q) => described.known.includes(q.ref)).map((q): [string, string] => [q.ref, q.quote]);
    const loose = quotesByRef(kind, input.items).filter(([ref]) => described.roles[ref] === 'quote' && described.known.includes(ref));
    const quotes = kind === 'words' ? quotesOf(input.items) : [];
    const found = Object.entries(described.quoteOf ?? {}).flatMap(([ref, i]): Array<[string, string]> => {
        const quote = quotes[i]?.quote;
        return quote && described.roles[ref] === 'paragraph' && described.known.includes(ref) ? [[ref, quote]] : [];
    });
    return [...loose, ...found];
}

/** What a chip needs of a quote to read the same after a reload: its first words, scanned like the text the model gets. */
async function quoteLabels(kind: Kind, input: FileSelectionInput, described: DescribedSelection, scan: FileSelectionDeps['scan'], name: string): Promise<Record<string, string> | null> {
    const labels: Record<string, string> = {};
    for (const [ref, quote] of labelledQuotes(kind, input, described)) {
        const scanned = await scan(quoteGlance(quote), name);
        if (!('blocked' in scanned) && scanned.text) labels[ref] = scanned.text;
    }
    return Object.keys(labels).length ? labels : null;
}

/** The block for the volatile prompt and the stored stub, or null when there is nothing to say. */
export async function resolveFileSelection(
    input: FileSelectionInput | null | undefined,
    ctx: SelectionCtx,
    deps: FileSelectionDeps,
): Promise<{ block: string; stored: StoredFileSelection } | null> {
    if (!input || !Array.isArray(input.items) || input.items.length === 0) return null;
    const found = selectedFile(input, ctx);
    if (!found) return null;
    const { file, kind, latest } = found;
    const described = await describeFor(kind, input, () => deps.readBytes(file.storageKey, ctx.userId), `${file.name} v${latest} = latest`, deps);
    if (!described) return null;
    const labels = await quoteLabels(kind, input, described, deps.scan, file.name);
    const stored: StoredFileSelection = {
        name: file.name, version: latest, items: described.known, roles: described.roles, ...(labels ? { labels } : {}),
        ...(described.columns ? { columns: described.columns } : {}),
        ...(described.paragraphs && Object.keys(described.paragraphs).length ? { paragraphs: described.paragraphs } : {}),
        stub: selectionStub(file.name, latest, described.known, described.roles),
    };
    const block = await blockOf(described, input, latest, file.name, deps.scan);
    if (kind === 'cells') return {
        block: `\nFor a question about a formula, quote the literal expression with its cell references exactly as shown. Describe columns separately if useful.\n${block}`,
        stored,
    };
    return { block: kind === 'pdf' ? `${block}\n${pdfChangePath(file.name, documentOfPdf(ctx.chatFiles ?? [], file.name))}` : block, stored };
}

/** Storage and the worker jobs; `scan` comes from the turn (it needs the turn's shield and conversation). */
export function defaultFileSelectionDeps(scan: FileSelectionDeps['scan']): FileSelectionDeps {
    const storage = nodeRequire('../../../stores/storageStore.js') as OfficeStorage;
    const sources = nodeRequire('../../../core/documents/preview/selectionSources.mts') as typeof import('../../../core/documents/preview/selectionSources.mts');
    const jobs = sources.defaultSelectionJobs();
    return {
        readBytes: (key, userId) => readOwnFile(key, userId, storage, officeEditLimits().maxFileBytes),
        describe: (bytes, refs, file, quotes) => sources.selectionJob('pptx.selection', bytes, refs, file, sources.withJobArgs(jobs, quotes?.length ? { quotes } : {})),
        describeCells: (bytes, refs, file) => sources.describeCells(bytes, refs, file, jobs),
        describeQuotes: (bytes, input, file) => sources.describeQuotes(bytes, input, file, jobs),
        scan,
    };
}
