/**
 * The compact selection block of a Word or Excel file, for what a person selected in the file panel
 * beside the chat. Each format has a worker job of its own ('docx.selection', 'xlsx.selection':
 * `args { refs, file }` → `{ text, known, unknown, roles }`, as 'pptx.selection').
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
    /** Per selected header cell the column under it (Excel). */
    columns?: Record<string, string>;
    /** A Word paragraph found from selected text: the index of that text in the input's quotes (its chip's words). */
    quoteOf?: Record<string, number>;
    /** A slide text box with a clicked line: the paragraphs (from 1) that hold it (PowerPoint). */
    paragraphs?: Record<string, number[]>;
}

export type RunSelectionJob = (request: { handler: string; buffer: Buffer; args?: unknown }) => Promise<{ result: unknown }>;

export interface SelectionJobs {
    runJob: RunSelectionJob;
}

export function defaultSelectionJobs(): SelectionJobs {
    const worker = nodeRequire('../ooxml/worker.mts') as typeof import('../ooxml/worker.mts');
    return { runJob: (request) => worker.runOoxmlJob(request) };
}

const QUOTE_CLIP = 300;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The format's own selection job ('pptx.selection', 'docx.selection', 'xlsx.selection') over the refs. */
export async function selectionJob(handler: string, bytes: Buffer, refs: readonly string[], file: string, jobs: SelectionJobs): Promise<DescribedSelection> {
    if (!refs.length) return { text: '', known: [], unknown: [], roles: {} };
    const { result } = await jobs.runJob({ handler, buffer: bytes, args: { refs, file } });
    const r = (result && typeof result === 'object' ? result : {}) as Partial<DescribedSelection>;
    const roles = r.roles && typeof r.roles === 'object' ? r.roles : {};
    const columns = r.columns && typeof r.columns === 'object' ? { columns: r.columns } : {};
    const paragraphs = r.paragraphs && typeof r.paragraphs === 'object' ? { paragraphs: r.paragraphs } : {};
    return { text: typeof r.text === 'string' ? r.text : '', known: strings(r.known), unknown: strings(r.unknown), roles, ...columns, ...paragraphs };
}

/** `jobs` with more arguments for the job ('pptx.selection' takes the clicked lines as `quotes`). */
export function withJobArgs(jobs: SelectionJobs, extra: Record<string, unknown>): SelectionJobs {
    if (!Object.keys(extra).length) return jobs;
    return { runJob: (request) => jobs.runJob({ ...request, args: { ...extra, ...(request.args && typeof request.args === 'object' ? request.args : {}) } }) };
}

/** The selected cells of a workbook, described by 'xlsx.selection'. */
export function describeCells(bytes: Buffer, refs: readonly string[], file: string, jobs: SelectionJobs): Promise<DescribedSelection> {
    return selectionJob('xlsx.selection', bytes, [...new Set(refs)], file, jobs);
}

export interface QuoteSelectionInput {
    quotes: QuoteInput[];
    /** Paragraph refs a resent message kept ("p:<id>"). */
    refs: string[];
    pageCount?: number;
}

interface QuotesJobResult { matches: QuoteMatch[]; known: string[]; unknown: string[]; texts: Record<string, string> }

const quoteRef = (page: number, i: number) => `page:${page}/quote:${i + 1}`;

/** The selected text of a Word document: mapped to its paragraphs, described by 'docx.selection'. */
export async function describeQuotes(bytes: Buffer, input: QuoteSelectionInput, file: string, jobs: SelectionJobs): Promise<DescribedSelection> {
    const { result } = await jobs.runJob({ handler: 'docx.quotes', buffer: bytes, args: { quotes: input.quotes, refs: input.refs, pageCount: input.pageCount } });
    const r = result as QuotesJobResult;
    const notes = r.matches.flatMap((m) => (m.note ? [`Page ${m.page}: ${m.note}`] : []));
    const loose = r.matches.flatMap((m, i) => (m.refs.length ? [] : [{ ref: quoteRef(m.page, i), page: m.page, quote: input.quotes[i]?.quote ?? '' }]));
    const described = await selectionJob('docx.selection', bytes, r.known, file, jobs);
    // A paragraph the quotes job found that the selection job does not know is left out with the others.
    const unknown = [...r.unknown, ...described.unknown.filter((ref) => !r.unknown.includes(ref))];
    const known = r.known.filter((ref) => !described.unknown.includes(ref));
    const roles: Record<string, string> = Object.fromEntries(known.map((ref) => [ref, 'paragraph']));
    for (const l of loose) roles[l.ref] = 'quote';
    const looseLines = loose.map((l) => `Page ${l.page}, no paragraph found; the selected text: ${JSON.stringify(clip(l.quote, QUOTE_CLIP))}`);
    const text = [known.length ? described.text : '', ...looseLines].filter(Boolean).join('\n');
    const quoteOf: Record<string, number> = {};
    r.matches.forEach((m, i) => { for (const ref of m.refs) if (known.includes(ref) && !(ref in quoteOf)) quoteOf[ref] = i; });
    return { text, known: [...known, ...loose.map((l) => l.ref)], unknown, roles, notes, quoteOf };
}
