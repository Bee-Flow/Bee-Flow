/**
 * One tool call → the row the activity card shows for it: the port of
 * agent-hub/src/components/chat/MessageItem/chatToolCallDisplay.js and of
 * getToolLabel in utils/helpers.js (pinned by toolDisplay.lockstep.test.ts).
 *
 * The row is named by the tool and qualified by the ONE argument a reader
 * would want next to it — the query, the URL, the file. Failure is read off
 * the result, because the stream marks nothing as failed: a guard refusal or
 * an `{ error }` result arrives as an ordinary one.
 *
 * The phone keeps a call's full result on the call itself (ToolActivity
 * `result`), so the web's resultFor — matching the k-th result named X to the
 * k-th call named X — is not needed: a live call has its result, a reloaded
 * one its preview.
 */

import type { TranslateFn } from '@/core/i18n';

import { fileStepArgs, fileStepRow, imageStepDetail, isFileStep } from './fileSteps';
import { isOfficeStep, officeStepTitle, say } from './officeSteps';
import { plainStepTitle } from './plainSteps';
import { steeredLine } from './steeredStep';
import type { ToolActivity } from './types';
import { pdfDownloadStep } from '../mirror/pdfDownloadStep';

/** The tool whose calls the thinking panel already narrates; never a row here. */
const HIDDEN_TOOLS = new Set(['sequentialthinking']);

/** agent-hub/src/utils/helpers.js TOOL_NAME_MAP. */
export const TOOL_NAME_MAP: Readonly<Record<string, string>> = {
    google_search: 'Google Search',
    terminal_exec: 'Terminal',
    python_interpreter: 'Python',
    web_browser: 'Web Browser',
    sql_query: 'Database',
    file_read: 'File System',
    api_fetcher: 'API Fetcher',
    sequentialthinking: 'Reasoning',
    browser_agent: 'Web Automation',
    document_reader: 'Doc Parser',
    arxiv_search: 'arXiv',
    scholar_search: 'Google Scholar',
    pubmed_search: 'PubMed',
    crossref_lookup: 'CrossRef',
    serper_search: 'Web Search',
    activate_skill: 'Activating skill',
    activate_session_skill: 'Activating chat skill',
    publish_session_skill_to_library: 'Saving skill to library',
    gamma_create_presentation: 'Gamma Create',
    gamma_create_from_template: 'Gamma Template',
    gamma_revise_as_new: 'Gamma Revise as New',
    gamma_get_generation_status: 'Gamma Status',
    gamma_list_themes: 'Gamma Themes',
    gamma_list_folders: 'Gamma Folders',
};

/** A human label for a tool name; snake_case → Title Case when it has none. */
export function toolLabel(name: string | undefined): string {
    if (!name) return 'Tool';
    if (Object.prototype.hasOwnProperty.call(TOOL_NAME_MAP, name)) return TOOL_NAME_MAP[name] as string;
    return name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The argument keys worth a place on the row, most telling first. */
const DETAIL_KEYS = [
    'query', 'q', 'search', 'url', 'path', 'file', 'filename', 'file_path', 'title', 'subject',
    'name', 'to', 'question', 'prompt', 'text', 'command', 'code', 'sql', 'expression', 'task',
];

const DETAIL_MAX = 90;

/** The calls minus the ones the card must not show. */
export function visibleTools(tools: readonly ToolActivity[] | undefined): ToolActivity[] {
    return (tools ?? []).filter((t) => t && !HIDDEN_TOOLS.has(t.name));
}

/** The one argument that says what the call was about, cut to a line. */
export function detailOf(args: unknown): string {
    if (!isPlainObject(args)) return '';
    let value: string | null = null;
    for (const key of DETAIL_KEYS) {
        value = str(args[key]);
        if (value) break;
    }
    if (!value) {
        const first = Object.entries(args).find(([k, v]) => !k.startsWith('_') && str(v));
        value = first ? str(first[1]) : null;
    }
    if (!value) return '';
    const line = value.replace(/\s+/g, ' ');
    return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line;
}

/** The value of `"error":"…"` at the start of a (possibly cut) JSON text, escaped quotes included, or null. */
function errorInJson(text: string): string | null {
    const tight = [...text.slice(0, 40)].filter((c) => c.trim() !== '').join('');
    if (!tight.startsWith('{"error":"')) return null;
    const open = text.indexOf('"', text.indexOf('"error"') + 7);
    let out = '';
    for (let i = open + 1; i < text.length; i += 1) {
        const c = text[i] as string;
        if (c === '\\' && i + 1 < text.length) {
            out += text[i + 1] === 'n' ? ' ' : (text[i + 1] as string);
            i += 1;
            continue;
        }
        if (c === '"') break;
        out += c;
    }
    return out;
}

/** Did the tool fail? The reason, or null for a result that reads as success. */
export function errorOf(result: unknown, preview?: unknown): string | null {
    if (isPlainObject(result)) {
        const e = str(result.error);
        if (e) return e;
        if (result.ok === false) return str(result.message) || str(result.reason) || JSON.stringify(result).slice(0, 120);
        return null;
    }
    const text = str(result) || str(preview);
    if (!text) return null;
    const lower = text.toLowerCase();
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored brackets: linear
    if (lower.startsWith('[tool blocked') || lower.startsWith('[tool input blocked')) return text.replace(/^\[|\]$/g, '');
    if (lower.startsWith('error:')) return text;
    const reason = errorInJson(text);
    if (reason !== null) return reason;
    return [...text].filter((c) => c.trim() !== '').join('').startsWith('{"ok":false') ? text.slice(0, 120) : null;
}

const NOTHING_FOUND = 'search returned 0 results';

/** Text without any white space, for comparing JSON however it was spaced. */
const squeezed = (text: string): string => [...text].filter((c) => c.trim() !== '').join('');

/** A result that says a search ran and found nothing: that is an answer, not a failure. */
function foundNothing(result: unknown, preview?: unknown): boolean {
    if (isPlainObject(result)) return result.noResults === true || (str(result.error) || '').toLowerCase().startsWith(NOTHING_FOUND);
    const text = str(result) || str(preview);
    if (!text) return false;
    const tight = squeezed(text);
    return tight.startsWith(`{"error":"${squeezed('Search returned 0 results')}`) || tight.includes('"noResults":true');
}

/** Words that mark a sentence as advice to the model rather than a statement of what happened. */
const MODEL_ADVICE = /\b(do not|don't|pass|try:|retry|you (should|must|can)|instead)\b/i;

/** A sentence that opens with an instruction to the model ("Say which file: …", "Name the pages …"). */
const COMMAND_OPENERS = new Set(['say', 'name', 'use', 'choose', 'call', 'leave', 'ask', 'pick', 'give', 'try', 'check', 'send', 'repeat', 'start', 'make', 'put', 'read', 'look']);

/** Text only an engine writes: markup, ids, argument names, numbered operations. */
function soundsLikeEngine(sentence: string): boolean {
    if ([...sentence].some((c) => '<>{}@`[]'.includes(c))) return true;
    if (sentence.split(' ').some((w) => w.length > 2 && w.includes('_') && !w.startsWith('_'))) return true;
    const words = sentence.toLowerCase().split(' ');
    const second = words[1] ?? '';
    if ((words[0] === 'operation' || words[0] === 'operations') && second >= '0' && second[0] !== undefined && second[0] <= '9') return true;
    return COMMAND_OPENERS.has((words[0] ?? '').replace(/[^a-z]/g, ''));
}

/**
 * The part of an error a member may read: the first sentence, when it only says what happened. A first sentence
 * that is itself advice, or that an engine wrote, yields null, and the row says it in its own plain words.
 */
function memberSafeError(error: string | null): string | null {
    if (!error) return null;
    const first = (error.split(/\s[—–-]\s|(?<=[.!?])\s+/)[0] ?? '').trim();
    if (!first || MODEL_ADVICE.test(first) || first.startsWith('[') || first.length > 160 || soundsLikeEngine(first)) return null;
    return first;
}

/** How a tool says a file or thing it was asked for is not there (the web's toolFailure.ts MISSING_SHAPES). */
const MISSING_SHAPES = ['there is no file', 'there is no such', 'no such file', 'no file called', 'no file named', 'not found', 'does not exist',
    "doesn't exist", 'could not find', 'cannot find', "can't find", 'is not a file in this conversation', 'is not in this conversation'];

/** The first quoted text in a sentence ("…", “…” or '…'), or null. */
function quoted(sentence: string): string | null {
    for (const [open, close] of [['"', '"'], ['“', '”'], ["'", "'"]] as const) {
        const at = sentence.indexOf(open);
        const end = at >= 0 ? sentence.indexOf(close, at + 1) : -1;
        if (end > at + 1) return sentence.slice(at + 1, end).trim() || null;
    }
    return null;
}

/** A tool's "not there" sentence: what it was about (the quoted name, or that it was a file); null for any other error. */
function missingOf(error: string): { name: string | null; file: boolean } | null {
    const first = (error.split(/(?<=[.!?])\s+/)[0] ?? '').trim();
    const lower = first.toLowerCase();
    if (!MISSING_SHAPES.some((shape) => lower.includes(shape))) return null;
    return { name: quoted(first), file: lower.includes('file') };
}

/** The reason a member reads (the web's reasonForMember): a missing file in plain words, a plain statement, else one plain line. */
function reasonForMember(error: string, t: TranslateFn | null | undefined): string {
    const missing = missingOf(error);
    if (missing?.name) return say(t, 'chat_file_steps.not_found', 'Could not find {name}', { name: missing.name });
    if (missing?.file) return say(t, 'chat_file_steps.not_found_any', 'Could not find the file');
    return (!missing && memberSafeError(error)) || say(t, 'chat_steps.failed_line', 'This step did not work');
}

/** A title starts with a capital, unless it starts with a file's name (the web's startCapital). */
function startCapital(title: string): string {
    const first = title.split(' ')[0] ?? '';
    const c = first.charAt(0);
    if (!c || first.includes('.') || c === c.toUpperCase()) return title;
    return c.toUpperCase() + title.slice(1);
}

export type ToolRowStatus = 'running' | 'done' | 'failed' | 'interrupted' | 'empty' | 'steered';

export interface ToolRow {
    title: string;
    detail: string;
    status: ToolRowStatus;
    error: string | null;
    /** What a finished step that found nothing says instead of a tick. */
    outcome: string | null;
    durationMs: number | null;
}

/** How a call ended, in the words the row shows: failed with its reason, found nothing, done, or still going. */
function endOf(tool: ToolActivity, streaming: boolean, t: TranslateFn | null | undefined): Pick<ToolRow, 'status' | 'error' | 'outcome'> {
    if (tool.status === 'running') return { status: streaming ? 'running' : 'interrupted', error: null, outcome: null };
    if (foundNothing(tool.result ?? null, tool.resultPreview)) return { status: 'empty', error: null, outcome: say(t, 'chat_steps.nothing_found', 'Nothing found') };
    // The server's verdict on a saved row stands when its cut-off preview no longer shows the error.
    const rawError = errorOf(tool.result ?? null, tool.resultPreview) ?? (tool.failed === true ? '' : null);
    const error = rawError !== null ? reasonForMember(rawError, t) : null;
    return { status: error || tool.status === 'error' ? 'failed' : 'done', error, outcome: null };
}

/** How long a call took, when it says when it started and ended. */
function durationOf(tool: ToolActivity): number | null {
    if (!Number.isFinite(tool.startTime) || !Number.isFinite(tool.endTime)) return null;
    return (tool.endTime as number) - (tool.startTime as number);
}

/**
 * The row for one call. `interrupted` is a call still running when the stream
 * ended — a stopped turn, a dropped connection — and gets no tick: nothing
 * says it finished. A tool that works on a file of the chat says in words what
 * it did to which file (./officeSteps.ts); `t` translates those words.
 */
export function describeTool(tool: ToolActivity, { streaming = false, t = null }: { streaming?: boolean; t?: TranslateFn | null } = {}): ToolRow {
    const durationMs = durationOf(tool);
    // A refusal that steered the assistant, or a PDF render that kept the delivered version: one calm line, no failure.
    const steered = tool.status === 'done' ? steeredLine(tool, tool.result ?? null, t ?? null) : null;
    if (steered) return { title: steered, detail: '', status: 'steered', error: null, outcome: null, durationMs };
    const running = tool.status === 'running' && streaming;
    const args = fileStepArgs(tool);
    const step = fileStepOrOffice(tool, args, t, running);
    const title = startCapital(step?.title ?? plainStepTitle(tool.name, t, running) ?? toolLabel(tool.name));
    const detail = step ? step.detail : (imageStepDetail(tool) ?? detailOf(args));
    return { title, detail, ...endOf(tool, streaming, t), durationMs };
}

/** The row of a call that has words of its own: a file read again, a file worked on, a PDF made. */
function fileStepOrOffice(
    tool: ToolActivity,
    args: Record<string, unknown> | undefined,
    t: TranslateFn | null | undefined,
    running: boolean,
): { title: string; detail: string } | null {
    if (isFileStep(tool.name)) return fileStepRow(tool.name, args, t, detailOf);
    if (isOfficeStep(tool.name)) return { title: officeStepTitle({ name: tool.name, args: tool.args, result: tool.result ?? null }, { t, running }), detail: '' };
    return pdfDownloadStep(tool.name, tool.args, t ?? null, running);
}

/** Bounded: a search result is kilobytes of JSON, and the sheet is a glance, not a viewer. */
const RESULT_MAX = 4000;

function payloadText(value: unknown): string | null {
    if (value == null) return null;
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    return text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}…` : text;
}

/**
 * What the raw-output sheet shows: the arguments without the model-facing `_`
 * fields, and the result — the whole thing while live, the stored preview
 * once reloaded.
 */
export function toolPayload(tool: ToolActivity): { args: string | null; result: string | null } {
    const args = isPlainObject(tool.args)
        ? Object.fromEntries(Object.entries(tool.args).filter(([k]) => !k.startsWith('_')))
        : null;
    const result = tool.result != null ? tool.result : str(tool.resultPreview);
    return { args: args && Object.keys(args).length ? payloadText(args) : null, result: payloadText(result) };
}

/** `1750` → `'1.8s'`, `840` → `'840ms'`; not a measurement → null (timelineParts.jsx). */
export function formatDurationMs(ms: number | null | undefined): string | null {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
    return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}
