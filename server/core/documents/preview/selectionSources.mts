/**
 * The compact selection block of a Word or Excel file, for what a person selected in the file panel
 * beside the chat. Each format has a worker job of its own for the full block ('docx.selection',
 * 'xlsx.selection': `args { refs, file }` → `{ text, known, unknown, roles }`, as 'pptx.selection').
 * Where that job is not in this build, a minimal block is made here (see SELECTION SEAM below):
 * the paragraphs' text for Word, the cells' values for Excel.
 *
 *   describeCells(bytes, refs, file, jobs)         refs "Sheet1!B2:D9", "'Q1 2026'!A:A"
 *   describeQuotes(bytes, input, file, jobs)       quotes { quote, page } mapped to "p:<id>" refs
 *                                                  (./docxQuotes.mts), plus refs a resent message kept
 *
 * Quotes that match no paragraph stay as text on their page ("page:3/quote:1", role 'quote'); the
 * model gets the quote.
 */
import { createRequire } from 'node:module';
import type { QuoteInput, QuoteMatch } from './docxQuotes.mts';

const nodeRequire = createRequire(import.meta.url);

export interface DescribedSelection {
    text: string;
    known: string[];
    unknown: string[];
    roles: Record<string, string>;
    notes?: string[];
}

export type RunSelectionJob = (request: { handler: string; buffer: Buffer; args?: unknown }) => Promise<{ result: unknown }>;

export interface SelectionJobs {
    runJob: RunSelectionJob;
    /** Whether this build's worker has a job of that name. */
    hasJob: (name: string) => boolean;
}

/** Whether the OOXML worker of this build runs a job of this name. */
export function hasOoxmlJob(name: string): boolean {
    const worker = nodeRequire('../ooxml/worker.mts') as typeof import('../ooxml/worker.mts');
    return Object.hasOwn(worker.OOXML_HANDLERS, name);
}

export function defaultSelectionJobs(): SelectionJobs {
    const worker = nodeRequire('../ooxml/worker.mts') as typeof import('../ooxml/worker.mts');
    return { runJob: (request) => worker.runOoxmlJob(request), hasJob: hasOoxmlJob };
}

const VALUE_CLIP = 80;
const QUOTE_CLIP = 300;
/** Cells listed per range by the minimal Excel block; the rest is counted. */
const CELLS_PER_RANGE = 40;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * SELECTION SEAM: the format's own selection job when this build has it, else null and the caller
 * makes the minimal block. Connect 'docx.selection' / 'xlsx.selection' by registering them in
 * ../ooxml/worker.mts; nothing here changes.
 */
async function fullBlock(handler: string, bytes: Buffer, refs: readonly string[], file: string, jobs: SelectionJobs): Promise<DescribedSelection | null> {
    if (!refs.length || !jobs.hasJob(handler)) return null;
    const { result } = await jobs.runJob({ handler, buffer: bytes, args: { refs, file } });
    const r = (result && typeof result === 'object' ? result : {}) as Partial<DescribedSelection>;
    if (typeof r.text !== 'string') return null;
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    return { text: r.text, known: list(r.known), unknown: list(r.unknown), roles: r.roles && typeof r.roles === 'object' ? r.roles : {} };
}

/** "Sheet1!B2:D9" → { sheet: "Sheet1", range: "B2:D9" }; a quoted name loses its quotes ('It''s' → It's). */
export function splitCellRef(ref: string): { sheet: string; range: string } | null {
    const bang = ref.lastIndexOf('!');
    if (bang <= 0 || bang === ref.length - 1) return null;
    let sheet = ref.slice(0, bang);
    if (sheet.length >= 2 && sheet.startsWith("'") && sheet.endsWith("'")) sheet = sheet.slice(1, -1).split("''").join("'");
    return sheet ? { sheet, range: ref.slice(bang + 1) } : null;
}

interface CellReadingLike { address?: unknown; value?: unknown; formula?: unknown }

function cellLine(c: CellReadingLike): string {
    const value = c.value === null || c.value === undefined ? '' : clip(typeof c.value === 'string' ? JSON.stringify(c.value) : String(c.value), VALUE_CLIP);
    const formula = typeof c.formula === 'string' ? (c.formula.startsWith('=') ? c.formula : `=${c.formula}`) : '';
    return `${String(c.address)} ${formula ? `${formula}${value ? ` → ${value}` : ''}` : value || '(empty)'}`;
}

async function rangeLines(bytes: Buffer, ref: string, jobs: SelectionJobs): Promise<string | null> {
    const at = splitCellRef(ref);
    if (!at) return null;
    const { result } = await jobs.runJob({ handler: 'xlsx.inspect', buffer: bytes, args: { view: 'cells', sheet: at.sheet, range: at.range } });
    const r = (result && typeof result === 'object' ? result : {}) as { error?: unknown; rows?: Array<{ cells?: CellReadingLike[] }> };
    if (typeof r.error === 'string') return null;
    const cells = (r.rows ?? []).flatMap((row) => row.cells ?? []);
    const shown = cells.slice(0, CELLS_PER_RANGE).map(cellLine);
    const more = cells.length > CELLS_PER_RANGE ? ` · +${cells.length - CELLS_PER_RANGE} more cells` : '';
    return `${ref}: ${shown.length ? shown.join(' · ') : 'no values'}${more}`;
}

/** The selected cells of a workbook: the 'xlsx.selection' job, else each range with its values. */
export async function describeCells(bytes: Buffer, refs: readonly string[], file: string, jobs: SelectionJobs): Promise<DescribedSelection> {
    const full = await fullBlock('xlsx.selection', bytes, refs, file, jobs);
    if (full) return full;
    const known: string[] = [];
    const unknown: string[] = [];
    const lines: string[] = [];
    for (const ref of [...new Set(refs)]) {
        const line = await rangeLines(bytes, ref, jobs);
        if (line) { known.push(ref); lines.push(line); } else unknown.push(ref);
    }
    const roles = Object.fromEntries(known.map((r) => [r, 'cells']));
    const text = known.length ? [`Selection (${file}; cells):`, ...lines, `Edit with sheet and range from these refs.`].join('\n') : '';
    return { text, known, unknown, roles };
}

export interface QuoteSelectionInput {
    quotes: QuoteInput[];
    /** Paragraph refs a resent message kept ("p:<id>"). */
    refs: string[];
    pageCount?: number;
}

interface QuotesJobResult { matches: QuoteMatch[]; known: string[]; unknown: string[]; texts: Record<string, string> }

const quoteRef = (page: number, i: number) => `page:${page}/quote:${i + 1}`;

/** The selected text of a Word document: mapped to its paragraphs, described by 'docx.selection' or by their text. */
export async function describeQuotes(bytes: Buffer, input: QuoteSelectionInput, file: string, jobs: SelectionJobs): Promise<DescribedSelection> {
    const { result } = await jobs.runJob({ handler: 'docx.quotes', buffer: bytes, args: { quotes: input.quotes, refs: input.refs, pageCount: input.pageCount } });
    const r = result as QuotesJobResult;
    const notes = r.matches.flatMap((m) => (m.note ? [`Page ${m.page}: ${m.note}`] : []));
    const loose = r.matches.flatMap((m, i) => (m.refs.length ? [] : [{ ref: quoteRef(m.page, i), page: m.page, quote: input.quotes[i]?.quote ?? '' }]));
    const roles: Record<string, string> = Object.fromEntries(r.known.map((ref) => [ref, 'paragraph']));
    for (const l of loose) roles[l.ref] = 'quote';
    const full = await fullBlock('docx.selection', bytes, r.known, file, jobs);
    const paragraphLines = full ? [full.text] : r.known.length ? [
        `Selection (${file}; paragraphs):`,
        ...r.known.map((ref) => `${ref} ${JSON.stringify(r.texts[ref] ?? '')}`),
        `Edit with paragraphId = the part after "p:".`,
    ] : [];
    const looseLines = loose.map((l) => `Page ${l.page}, no paragraph found; the selected text: ${JSON.stringify(clip(l.quote, QUOTE_CLIP))}`);
    const text = [...paragraphLines, ...looseLines].filter(Boolean).join('\n');
    return { text, known: [...r.known, ...loose.map((l) => l.ref)], unknown: r.unknown, roles, notes };
}
