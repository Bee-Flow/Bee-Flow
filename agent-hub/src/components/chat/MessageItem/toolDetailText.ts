// What a step of the answer was asked and what came back, in words (the card opened on two panes
// of JSON, which says nothing to someone who is not a developer). The raw payload stays one click further, under
// "Technical details"; this file only decides what to say before that click.
import type { TranslateFn } from '@/hooks/useTranslation';

type Dict = Record<string, unknown>;

const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);

/** Argument names a member meets most, in words; any other name is its own words ("max_results" → "Max results"). */
const ARG_LABELS: Record<string, [string, string]> = {
    query: ['chat_steps.arg.query', 'Search terms'],
    q: ['chat_steps.arg.query', 'Search terms'],
    name: ['chat_steps.arg.file', 'File'],
    path: ['chat_steps.arg.file', 'File'],
    image: ['chat_steps.arg.file', 'File'],
    filename: ['chat_steps.arg.file', 'File'],
    pages: ['chat_steps.arg.pages', 'Pages'],
    max_results: ['chat_steps.arg.max_results', 'Number of results'],
    url: ['chat_steps.arg.url', 'Address'],
    to: ['chat_steps.arg.to', 'To'],
    subject: ['chat_steps.arg.subject', 'Subject'],
    title: ['chat_steps.arg.title', 'Title'],
    prompt: ['chat_steps.arg.prompt', 'Request'],
};

const VALUE_MAX = 240;

function wordsOf(name: string): string {
    const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
    return words ? words[0].toUpperCase() + words.slice(1) : name;
}

function valueText(value: unknown): string | null {
    if (value == null || value === '') return null;
    if (typeof value === 'string') return value.length > VALUE_MAX ? `${value.slice(0, VALUE_MAX)}…` : value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) return value.join(', ') || null;
    // An object or a list of objects is the tool's own data format, not words: it stays under the technical details.
    return null;
}

/** The arguments as "label: value" lines, the model-facing `_` ones left out. */
export function askedLines(args: unknown, t: TranslateFn): { label: string; value: string }[] {
    if (!isDict(args)) return [];
    const lines: { label: string; value: string }[] = [];
    for (const [name, raw] of Object.entries(args)) {
        if (name.startsWith('_') || (typeof raw === 'string' && raw.startsWith('asset:'))) continue;
        const value = valueText(raw);
        if (value == null) continue;
        const known = ARG_LABELS[name];
        lines.push({ label: known ? t(known[0], known[1]) : wordsOf(name), value });
    }
    return lines;
}

/** The field of a result that holds its words. */
const TEXT_FIELDS = ['text', 'content', 'markdown', 'answer', 'summary', 'message', 'output', 'result', 'body'] as const;
/** The field of a result that holds its rows. */
const LIST_FIELDS = ['results', 'items', 'files', 'documents', 'rows', 'matches', 'events', 'messages', 'records'] as const;
const TITLE_FIELDS = ['title', 'name', 'filename', 'subject', 'path', 'url'] as const;
const ITEMS_SHOWN = 5;

export interface ReadableResult {
    /** The words of the result, when it has any. */
    text: string | null;
    /** The rows it listed, by name: the first few, and how many there were. */
    items: { names: string[]; total: number } | null;
    /** Nothing readable was found: the technical details are all there is. */
    empty: boolean;
}

const NOTHING: ReadableResult = { text: null, items: null, empty: true };

function nameOf(row: unknown): string | null {
    if (typeof row === 'string') return row;
    if (!isDict(row)) return null;
    for (const field of TITLE_FIELDS) {
        const v = row[field];
        if (typeof v === 'string' && v.trim()) return v;
    }
    return null;
}

function listOf(rows: unknown[]): ReadableResult['items'] {
    const names = rows.map(nameOf).filter((n): n is string => !!n);
    return names.length ? { names: names.slice(0, ITEMS_SHOWN), total: rows.length } : null;
}

function fromDict(value: Dict): ReadableResult {
    let text: string | null = null;
    for (const field of TEXT_FIELDS) {
        const v = value[field];
        if (typeof v === 'string' && v.trim()) { text = v.trim(); break; }
    }
    let items: ReadableResult['items'] = null;
    for (const field of LIST_FIELDS) {
        const v = value[field];
        if (Array.isArray(v) && v.length) { items = listOf(v); if (items) break; }
    }
    return { text, items, empty: !text && !items };
}

/**
 * A stored result is the first 200 characters of its JSON: it no longer parses. The words are still in it, behind
 * the name of their field; this reads them out and marks the cut.
 */
function fromCutJson(json: string): ReadableResult {
    for (const field of TEXT_FIELDS) {
        for (const opener of [`"${field}":"`, `"${field}": "`]) {
            const at = json.indexOf(opener);
            if (at === -1) continue;
            let body = json.slice(at + opener.length);
            // A whole value ends at its closing quote; a cut one runs to the end.
            const close = closingQuote(body);
            const cut = close === -1;
            if (!cut) body = body.slice(0, close);
            const text = unescapeJson(body).trim();
            if (text) return { text: cut ? `${text}…` : text, items: null, empty: false };
        }
    }
    return NOTHING;
}

/** The index of the first quote that is not escaped, or -1. */
function closingQuote(body: string): number {
    for (let i = 0; i < body.length; i++) {
        if (body[i] === '\\') { i++; continue; }
        if (body[i] === '"') return i;
    }
    return -1;
}

function unescapeJson(body: string): string {
    // A cut can land in the middle of an escape: drop the lone backslash.
    const whole = body.endsWith('\\') && !body.endsWith('\\\\') ? body.slice(0, -1) : body;
    return whole.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

/** What came back, in words: the text of the result, or the names of what it listed. */
export function readableResult(value: unknown): ReadableResult {
    if (value == null) return NOTHING;
    if (Array.isArray(value)) {
        const items = listOf(value);
        return { text: null, items, empty: !items };
    }
    if (isDict(value)) return fromDict(value);
    if (typeof value !== 'string') return { text: String(value), items: null, empty: false };
    const text = value.trim();
    if (!text) return NOTHING;
    if (text.startsWith('{') || text.startsWith('[')) {
        try {
            return readableResult(JSON.parse(text));
        } catch {
            return fromCutJson(text);
        }
    }
    return { text, items: null, empty: false };
}

/** The names a step kept with its row (server core/tools/stepFacts.mts `summary`), shape-checked; null when it kept none. */
export function storedSummary(summary: unknown): ReadableResult['items'] {
    if (!isDict(summary) || !Array.isArray(summary.items)) return null;
    const names = summary.items.filter((n): n is string => typeof n === 'string' && !!n);
    if (names.length === 0) return null;
    const total = typeof summary.total === 'number' && summary.total >= names.length ? summary.total : names.length;
    return { names, total };
}
