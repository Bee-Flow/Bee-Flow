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
import { isPlainObject, str } from '../mirror/stepText';
import { errorOf, foundNothing, memberSafeError, missingOf } from '../mirror/toolFailure';

export { errorOf };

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
