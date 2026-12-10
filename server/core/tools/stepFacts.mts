/**
 * What a chat keeps of a tool step besides the start of its result: the facts the step list and the summary under an
 * answer are built from, the same while the answer streams (on `tool_end`) and after a reload (on the history row).
 *
 *   effect   'reads' | 'writes' | 'sends', only for a tool the side-effect map lists by name. An unlisted name (an MCP
 *            tool, a new integration) gets none: the chat then says "used", never "read" or "changed" on a guess.
 *   sources  the web pages a search listed or a page read opened: title and address, capped.
 *   summary  the names of what a result listed (the first few) and how many there were.
 *
 * Nothing here changes what the model reads: the facts are taken FROM the result, next to it. The search tools answer
 * with markdown that ends in a "## Sources" list of their own making (integrations/nodeSearchTools.js,
 * integrations/searchServiceAnswer.mts); that list is read back with plain string operations.
 *
 * The values are user data of the conversation: they are stored on the same row as `resultPreview`, and the same
 * token restore runs over them before the row is saved (restoreStepFacts).
 */

import { createRequire } from 'node:module';

import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

export interface StepSource { title: string; url: string }
export interface StepSummary { items: string[]; total: number }
export interface StepFacts { effect?: 'reads' | 'writes' | 'sends'; sources?: StepSource[]; summary?: StepSummary; filename?: string }

/** Web sources kept per step (0 = no cap). */
const sourcesMax = (): number => envInt('CHAT_STEP_SOURCES_MAX', 10, { min: 0 });
/** Names of listed items kept per step (0 = no cap). */
const itemsMax = (): number => envInt('CHAT_STEP_SUMMARY_ITEMS', 5, { min: 0 });

const TITLE_MAX = 160;
const URL_MAX = 2000;
const NAME_MAX = 120;

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const capped = <T,>(list: T[], max: number): T[] => (max > 0 ? list.slice(0, max) : list);

function isWebAddress(url: string): boolean {
    const lower = url.toLowerCase();
    return (lower.startsWith('https://') || lower.startsWith('http://')) && !url.includes(' ') && url.length <= URL_MAX;
}

const SOURCES_HEADING = '\n## Sources\n';

/** One line of the list: `[3] [Title](https://…)`. A line without an address names no source. */
function sourceOfLine(line: string): StepSource | null {
    const text = line.trim();
    if (!text.startsWith('[')) return null;
    const afterNumber = text.indexOf('] [');
    if (afterNumber < 0 || !text.endsWith(')')) return null;
    const link = text.lastIndexOf('](');
    if (link <= afterNumber) return null;
    const title = text.slice(afterNumber + 3, link).trim();
    const url = text.slice(link + 2, -1).trim();
    return isWebAddress(url) ? { title: cut(title, TITLE_MAX), url } : null;
}

/** The "## Sources" list a search tool ends its answer with. */
function listedSources(markdown: string): StepSource[] {
    const at = markdown.lastIndexOf(SOURCES_HEADING);
    if (at < 0) return [];
    const out: StepSource[] = [];
    for (const line of markdown.slice(at + SOURCES_HEADING.length).split('\n')) {
        const source = sourceOfLine(line);
        if (source) out.push(source);
        // A numbered line without an address is still part of the list; anything else ends it.
        else if (!line.trim().startsWith('[')) break;
    }
    return out;
}

/** The tools that open one page by its address. */
const PAGE_TOOLS = new Set(['read_url', 'web_screenshot']);

function sourcesOf(name: string, args: unknown, result: unknown, failed: boolean): StepSource[] {
    if (failed) return [];
    if (PAGE_TOOLS.has(name)) {
        const url = isDict(args) && typeof args.url === 'string' ? args.url.trim() : '';
        const title = isDict(result) && typeof result.title === 'string' ? result.title.trim() : '';
        return isWebAddress(url) ? [{ title: cut(title, TITLE_MAX), url }] : [];
    }
    return typeof result === 'string' && result.startsWith('# Search Results for:') ? listedSources(result) : [];
}

/** The field of a result that holds its rows, and of a row its name: the chat's own reader (agent-hub toolDetailText.ts). */
const LIST_FIELDS = ['results', 'items', 'files', 'documents', 'rows', 'matches', 'events', 'messages', 'records'] as const;
const NAME_FIELDS = ['title', 'name', 'filename', 'subject', 'path', 'url'] as const;

function nameOf(row: unknown): string | null {
    if (typeof row === 'string') return row.trim() || null;
    if (!isDict(row)) return null;
    for (const field of NAME_FIELDS) {
        const v = row[field];
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return null;
}

function summaryOf(result: unknown): StepSummary | null {
    let rows: unknown[] | null = Array.isArray(result) ? result : null;
    if (!rows && isDict(result)) {
        for (const field of LIST_FIELDS) {
            const v = result[field];
            if (Array.isArray(v) && v.length) { rows = v; break; }
        }
    }
    if (!rows || rows.length === 0) return null;
    const names = rows.map(nameOf).filter((n): n is string => !!n);
    if (names.length === 0) return null;
    return { items: capped(names, itemsMax()).map((n) => cut(n, NAME_MAX)), total: rows.length };
}

function effectOfListed(name: string): StepFacts['effect'] | undefined {
    const map = nodeRequire('../automationModel/sideEffectMap.js') as { READ_ONLY: Set<string>; SIDE_EFFECTS: Set<string>; SENDS: Set<string> };
    if (map.SENDS.has(name)) return 'sends';
    if (map.READ_ONLY.has(name)) return 'reads';
    return map.SIDE_EFFECTS.has(name) ? 'writes' : undefined;
}

/** The facts of one finished step. `failed`: the result is a refusal or an error, so it lists and opened nothing. */
export function stepFacts(name: unknown, args: unknown, result: unknown, failed = false): StepFacts {
    const tool = typeof name === 'string' ? name : '';
    const facts: StepFacts = {};
    const effect = tool ? effectOfListed(tool) : undefined;
    if (effect) facts.effect = effect;
    if (tool === 'office_edit' && isDict(result) && typeof result.sourceName === 'string') facts.filename = cut(result.sourceName, NAME_MAX);
    const sources = capped(sourcesOf(tool, args, result, failed), sourcesMax());
    if (sources.length) facts.sources = sources;
    const summary = failed ? null : summaryOf(result);
    if (summary) facts.summary = summary;
    return facts;
}

/** The token restore of a stored row's facts, in place: the person reads real values, as in `resultPreview`. */
export function restoreStepFacts(stored: object, restore: (text: string) => string): void {
    const row = stored as { sources?: unknown; summary?: unknown; filename?: unknown };
    if (typeof row.filename === 'string') row.filename = restore(row.filename);
    if (Array.isArray(row.sources)) {
        for (const source of row.sources) {
            if (!isDict(source)) continue;
            if (typeof source.title === 'string') source.title = restore(source.title);
            if (typeof source.url === 'string') source.url = restore(source.url);
        }
    }
    if (isDict(row.summary) && Array.isArray(row.summary.items)) {
        row.summary.items = row.summary.items.map((item) => (typeof item === 'string' ? restore(item) : item));
    }
}
