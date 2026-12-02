/**
 * One chat tool call → the row the activity card shows for it.
 *
 * The chat's sibling of automation/Builder/chat/toolCallDisplay.js and
 * AppStudio/chat/appToolCallDisplay.js. Those read a builder tool's `result`
 * to name what it built; a chat tool has no such answer, so the row is named
 * by the tool (getToolLabel, the same word the "How I got this answer" panel
 * used) and qualified by the ONE argument a reader would want to see next to
 * it — the query, the URL, the file — rather than a fan of key/value chips.
 *
 * Everything here is pure so the card can be tested without a DOM, and so
 * the ActivityIndicator below the card can ask the same question ("is there
 * a card above me?") without duplicating the filter.
 */

import type { ToolTimes } from '../answerTrace.types';
import type { SkillSummary } from '@/hooks/useChatEngine/types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { getToolLabel } from '@/utils/helpers';
import { EXCEL_EDIT_KINDS, EXCEL_FORMAT_OPS, EXCEL_PICTURE_OPS, excelEditKind } from './officeExcelSteps';
import { WORD_EDIT_KINDS, WORD_FORMAT_OPS, WORD_PICTURE_OPS, wordEditKind } from './officeWordSteps';
import { pdfDownloadStep } from './pdfDownloadStep';

/** One tool call of a turn, as `toolHistory` records it. */
export interface ToolEntry {
    name?: string;
    status?: string;
    args?: Record<string, unknown>;
    startTime?: number;
    endTime?: number;
    resultPreview?: unknown;
    [key: string]: unknown;
}

/** The parts of a message these helpers read. */
interface ToolMessage {
    toolHistory?: unknown;
    toolResults?: unknown;
}

interface DescribeOptions {
    t?: TranslateFn | null;
    sessionSkills?: SkillSummary[];
    result?: unknown;
    streaming?: boolean;
}

/** The tool the thinking panel already narrates: never a row here. */
const HIDDEN_TOOLS = new Set<string | undefined>(['sequentialthinking']);

/**
 * The template-fill tools: the form under the answer (TemplateFillCard) shows
 * what they did in the person's own terms, so they get a row only WHILE they
 * run, saying in plain words what the assistant is doing ("Filling in the
 * form · 4 fields"); once done, the form takes over.
 */
const FILL_STEPS: Record<string, [key: string, fallback: string]> = {
    document_templates_list: ['doc_members.step_templates', 'Looking up templates'],
    template_fill_start: ['doc_members.step_start', 'Opening the template'],
    template_fill_set_values: ['doc_members.step_values', 'Filling in the form'],
    template_fill_status: ['doc_members.step_status', 'Checking what is filled in'],
    template_fill_finish: ['doc_members.step_finish', 'Finishing the document'],
};
const isFillStep = (name: unknown): name is string => typeof name === 'string' && Object.hasOwn(FILL_STEPS, name);
const shown = (e: ToolEntry): boolean => !HIDDEN_TOOLS.has(e.name) && (!isFillStep(e.name) || e.status === 'running');

/** A running template-fill step's row: its plain title, and how many fields it fills in. */
function fillStepRow(name: string, args: unknown, t: TranslateFn | null): { title: string; detail: string } {
    const [key, fallback] = FILL_STEPS[name];
    const values = isPlainObject(args) && isPlainObject(args.values) ? Object.keys(args.values).length : 0;
    const count = values === 1 ? (t ? t('doc_members.step_field_one', '1 field') : '1 field')
        : values > 1 ? (t ? t('doc_members.step_fields', '{count} fields', { count: values }) : `${values} fields`) : '';
    return { title: t ? t(key, fallback) : fallback, detail: count };
}

/**
 * Reading an earlier file of the chat again (server core/documents/chatFiles.mts):
 * the row says which file and which pages, like the other steps ("Read pages
 * 3–5 of Contract.pdf"); a search keeps its query as the detail.
 * `read_attachment` is read_file's earlier name, still in stored chats.
 */
const FILE_READ_TOOLS = new Set<string>(['read_file', 'read_attachment']);
const isFileStep = (name: string) => FILE_READ_TOOLS.has(name) || name === 'view_image';

function fileStepRow(name: string, args: unknown, t: TranslateFn | null): { title: string; detail: string } | null {
    const a = isPlainObject(args) ? args : {};
    const file = str(a.name);
    if (!file) return null;
    const say = (key: string, fallback: string, vars: Record<string, string>) => {
        if (t) return t(key, fallback, vars);
        return Object.entries(vars).reduce((text, [k, v]) => text.split(`{${k}}`).join(v), fallback);
    };
    if (name === 'view_image') return { title: say('chat_files.step_view_image', 'Looked at {name} again', { name: file }), detail: '' };
    const pages = str(a.pages) || (typeof a.pages === 'number' ? String(a.pages) : null);
    if (pages) {
        const shown = pages.split('-').map(p => p.trim()).join('–');
        return shown.includes('–')
            ? { title: say('chat_files.step_read_pages', 'Read pages {pages} of {name}', { pages: shown, name: file }), detail: '' }
            : { title: say('chat_files.step_read_page', 'Read page {page} of {name}', { page: shown, name: file }), detail: '' };
    }
    const query = str(a.query);
    if (query) return { title: say('chat_files.step_search', 'Searched {name}', { name: file }), detail: detailOf({ query }) };
    return { title: say('chat_files.step_read', 'Read {name}', { name: file }), detail: '' };
}

/**
 * Looking into or changing a file the person gave the chat (server integrations/officeFileTools.mts):
 * the row names the file ("Changed report.docx"), and says it is going on while it runs.
 */
const OFFICE_STEPS: Record<string, [done: string, doneFallback: string, doing: string, doingFallback: string]> = {
    office_inspect: ['office_files.step_inspect_done', 'Looked into {name}', 'office_files.step_inspect_doing', 'Looking into {name}'],
    office_edit: ['office_files.step_edit_done', 'Changed {name}', 'office_files.step_edit_doing', 'Changing {name}'],
};
const isOfficeStep = (name: string) => Object.hasOwn(OFFICE_STEPS, name);

/** An edit that only changes the look, or one that puts a picture in, says so (server core/documents/ooxml/pptx/edit.mts). */
const FORMAT_OPS = new Set([
    'format_text', 'set_fill_line', 'set_geometry', 'copy_geometry', 'align', 'distribute', 'add_shape', 'set_background',
    'set_slide_layout', 'set_theme', 'format_range', 'set_column_width', 'set_row_height', ...EXCEL_FORMAT_OPS, ...WORD_FORMAT_OPS,
]);
const PICTURE_OPS = new Set(['replace_picture', 'add_picture', ...EXCEL_PICTURE_OPS, ...WORD_PICTURE_OPS]);
const OFFICE_EDIT_KINDS = {
    format: ['office_files.step_format_done', 'Restyled {name}', 'office_files.step_format_doing', 'Restyling {name}'],
    picture: ['office_files.step_picture_done', 'Put a picture in {name}', 'office_files.step_picture_doing', 'Putting a picture in {name}'],
    ...EXCEL_EDIT_KINDS,
    ...WORD_EDIT_KINDS,
} as const;

function officeEditKind(args: Record<string, unknown>): keyof typeof OFFICE_EDIT_KINDS | null {
    const ops = Array.isArray(args.operations) ? args.operations.filter(isPlainObject) : [];
    if (!ops.length) return null;
    const names = ops.map((op) => str(op.op) ?? '');
    if (names.some((n) => PICTURE_OPS.has(n)) || ops.some((op) => op.image !== undefined && op.image !== null)) return 'picture';
    return excelEditKind(names) ?? wordEditKind(names) ?? (names.every((n) => FORMAT_OPS.has(n)) ? 'format' : null);
}

function officeStepRow(name: string, args: unknown, t: TranslateFn | null, running: boolean): { title: string; detail: string } {
    const a = isPlainObject(args) ? args : {};
    const file = (isPlainObject(a.file) ? str(a.file.name) : str(a.file)) || (t ? t('office_files.a_file', 'a file') : 'a file');
    const kind = name === 'office_edit' ? officeEditKind(a) : null;
    const [done, doneFallback, doing, doingFallback] = kind ? OFFICE_EDIT_KINDS[kind] : OFFICE_STEPS[name];
    const [key, fallback] = running ? [doing, doingFallback] : [done, doneFallback];
    return { title: t ? t(key, fallback, { name: file }) : fallback.split('{name}').join(file), detail: '' };
}

/**
 * The tools that work on a document of the library: a plain sentence for the
 * row, and no document id beside it (the id says nothing to a reader).
 */
const DOCUMENT_STEPS: Record<string, [key: string, fallback: string]> = {
    document_read: ['chat_flow.tool_document_read', 'Read the document'],
    document_write: ['chat_flow.tool_document_write', 'Wrote the document'],
    document_edit: ['chat_flow.tool_document_edit', 'Edited the document'],
    document_download: ['chat_flow.tool_document_download', 'Prepared the document for download'],
    document_add_to_project: ['chat_flow.tool_document_add_to_project', 'Added the document to the project'],
};

function documentStepTitle(name: string, t: TranslateFn | null): string | null {
    if (!Object.hasOwn(DOCUMENT_STEPS, name)) return null;
    const [key, fallback] = DOCUMENT_STEPS[name];
    return t ? t(key, fallback) : fallback;
}

/**
 * The steps a chat takes most, as a plain sentence in the reader's language instead of the tool's own name
 * ("Agent Search", "Create Word Document"): what was done, and what is being done while it runs.
 */
const PLAIN_STEPS: Record<string, [done: string, doneFallback: string, doing: string, doingFallback: string]> = {
    agent_search: ['chat_steps.did.search', 'Searched the internet', 'chat_steps.doing.search', 'Searching the internet'],
    read_url: ['chat_steps.did.read_url', 'Read a web page', 'chat_steps.doing.read_url', 'Reading a web page'],
    browse_web: ['chat_steps.did.browse', 'Opened a website', 'chat_steps.doing.browse', 'Opening a website'],
    create_word_document: ['chat_steps.did.word', 'Made a Word document', 'chat_steps.doing.word', 'Making a Word document'],
    create_spreadsheet: ['chat_steps.did.excel', 'Made an Excel file', 'chat_steps.doing.excel', 'Making an Excel file'],
    create_presentation: ['chat_steps.did.slides', 'Made a presentation', 'chat_steps.doing.slides', 'Making a presentation'],
    create_document: ['chat_steps.did.document', 'Made a document', 'chat_steps.doing.document', 'Making a document'],
    generate_image: ['chat_steps.did.image', 'Made an image', 'chat_steps.doing.image', 'Making an image'],
    crop_image: ['chat_gallery.step_crop_done', 'Cropped an image', 'chat_gallery.step_crop_doing', 'Cropping an image'],
    memory_search: ['chat_steps.did.memory_search', 'Looked in memory', 'chat_steps.doing.memory_search', 'Looking in memory'],
    memory_remember: ['chat_steps.did.memory_remember', 'Remembered this', 'chat_steps.doing.memory_remember', 'Remembering this'],
};

/** A plain sentence for a common step, or null for a tool that keeps its own name. `running`: said as going on. */
export function plainStepTitle(name: string | null | undefined, t: TranslateFn | null, running = false): string | null {
    if (!name || !Object.hasOwn(PLAIN_STEPS, name)) return null;
    const [done, doneFallback, doing, doingFallback] = PLAIN_STEPS[name];
    const [key, fallback] = running ? [doing, doingFallback] : [done, doneFallback];
    return t ? t(key, fallback) : fallback;
}

const SESSION_SKILL_TOOL_NAMES = new Set<string | undefined>(['activate_session_skill', 'activate_skill']);

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
/** An id (a UUID, or a long run of hex): it names a record for the machine and tells a reader nothing. */
const isOpaqueId = (v: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) || /^[0-9a-f]{24,}$/i.test(v);
const readable = (v: unknown): string | null => { const s = str(v); return s && !isOpaqueId(s) ? s : null; };

/**
 * The argument keys worth a place on the row, most telling first. A search
 * has a `query`, a fetch a `url`, a file tool a `path`: one of these says what
 * the call was about; `limit: 10` does not.
 */
const DETAIL_KEYS = [
    'query', 'q', 'search', 'url', 'path', 'file', 'filename', 'file_path', 'title', 'subject',
    'name', 'to', 'question', 'prompt', 'text', 'command', 'code', 'sql', 'expression', 'task',
];

const DETAIL_MAX = 90;

/** `msg.toolHistory` minus the rows the card must not show. */
export function visibleToolHistory(msg: ToolMessage | null | undefined): ToolEntry[] {
    const history = Array.isArray(msg?.toolHistory) ? msg.toolHistory : [];
    return history.filter((e: ToolEntry) => isPlainObject(e) && shown(e));
}

/**
 * For activate_session_skill / activate_skill, the skill's own name ("Step 2:
 * Draft the reply") beats the tool's. Same rule the old chip applied.
 */
function skillAwareLabel(t: TranslateFn | null, entry: ToolEntry, sessionSkills: SkillSummary[]) {
    if (!SESSION_SKILL_TOOL_NAMES.has(entry.name)) return null;
    const ids = Array.isArray(entry.args?.skill_ids) ? entry.args.skill_ids : [];
    if (ids.length === 0 || !Array.isArray(sessionSkills) || sessionSkills.length === 0) return null;
    const match = sessionSkills.find((s: SkillSummary) => s.id === ids[0]);
    if (!match) return null;
    return typeof match.order === 'number'
        ? (t ? t('chat.msg.tool_skill_step', 'Step {order}: {name}', { order: match.order, name: match.name })
            : `Step ${match.order}: ${match.name}`)
        : match.name;
}

const isImageAsset = (value: string | null): boolean => !!value?.startsWith('asset:');

function imageStepDetail(name: string, entry: ToolEntry | null | undefined, result: unknown): string | null {
    if (name !== 'crop_image' && name !== 'generate_image') return null;
    const filename = isPlainObject(result) ? str(result.filename) : null;
    const image = str(entry?.args?.image);
    return filename || str(entry?.filename) || str(entry?.args?.filename) || (!isImageAsset(image) ? image : null) || '';
}

function fileStepArgs(name: string, args: ToolEntry['args'], result: unknown, persistedName: unknown) {
    if (name !== 'view_image' || !isImageAsset(str(args?.name))) return args;
    return { ...args, name: (isPlainObject(result) ? str(result.filename) : null) || str(persistedName) };
}

/** The one argument that says what the call was about, cut to a line. */
export function detailOf(args: Record<string, unknown> | null | undefined) {
    if (!isPlainObject(args)) return '';
    let value = null;
    for (const key of DETAIL_KEYS) {
        const v = readable(args[key]);
        if (v) { value = v; break; }
    }
    if (!value) {
        const first = Object.entries(args).find(([k, v]) => !k.startsWith('_') && readable(v));
        value = first ? readable(first[1]) : null;
    }
    if (!value) return '';
    const line = value.replace(/\s+/g, ' ');
    return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line;
}

/**
 * Did the tool fail? The stream carries no status for it — a refusal arrives
 * as an ordinary result — so the result itself is read: a `{ error }` object,
 * the guard's "[Tool blocked …]" strings, or a preview that starts that way.
 * Returns the reason, or null for a result that reads as success.
 */
export function errorOf(result: unknown, preview?: unknown) {
    if (isPlainObject(result)) {
        const e = str(result.error);
        if (e) return e;
        if (result.ok === false) return str(result.message) || str(result.reason) || JSON.stringify(result).slice(0, 120);
        return null;
    }
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored patterns whose whitespace runs are separated by literals: linear
    const text = str(result) || str(preview);
    if (!text) return null;
    if (/^\[Tool (input )?blocked/i.test(text)) return text.replace(/^\[|\]$/g, '');
    if (/^Error:/i.test(text)) return text;
    const m = /^\s*\{\s*"error"\s*:\s*"([^"]*)"/.exec(text);
    if (m) return m[1];
    return null;
}

const NOTHING_FOUND = 'search returned 0 results';

/** Text without any white space, for comparing JSON however it was spaced. */
const squeezed = (text: string): string => [...text].filter(c => c.trim() !== '').join('');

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

/**
 * The part of an error a member may read: the first sentence, when it only says what happened. Results stored
 * before the advice moved to its own field still carry it behind the first sentence or a dash; a first sentence
 * that is itself advice yields null, and the caller says it in its own plain words.
 */
function memberSafeError(error: string | null): string | null {
    if (!error) return null;
    const first = error.split(/\s[—–-]\s|(?<=[.!?])\s+/)[0].trim();
    if (!first || MODEL_ADVICE.test(first) || first.startsWith('[') || first.length > 160) return null;
    return first;
}

/**
 * The full result for the i-th history entry, when the message still has it.
 * `toolResults` is a flat list in call order with the tool's name on each
 * entry, so the k-th result named X belongs to the k-th history row named X.
 * A persisted message has no `toolResults` at all; then the 200-char
 * `resultPreview` is all there is, and null says so.
 */
export function resultFor(msg: ToolMessage | null | undefined, index: number) {
    const history = visibleToolHistory(msg);
    const entry = history[index];
    if (!entry) return null;
    const results = Array.isArray(msg?.toolResults) ? msg.toolResults : [];
    const ordinal = history.slice(0, index).filter((e: ToolEntry) => e.name === entry.name).length;
    let seen = 0;
    for (const r of results) {
        if (!isPlainObject(r) || r.name !== entry.name) continue;
        if (seen === ordinal) return r.result;
        seen += 1;
    }
    return null;
}

/**
 * `interrupted` is a row that was still running when the stream ended — a
 * stopped turn, a dropped connection. It gets no tick: nothing says it
 * finished, and a tick would.
 */
export function describeChatTool(entry: ToolEntry | null | undefined, { t = null, sessionSkills = [], result = null, streaming = false }: DescribeOptions = {}) {
    const name = str(entry?.name) || '';
    const displayArgs = fileStepArgs(name, entry?.args, result, entry?.filename);
    const step = isFillStep(name) ? fillStepRow(name, entry?.args, t)
        : isFileStep(name) ? fileStepRow(name, displayArgs, t)
            : isOfficeStep(name) ? officeStepRow(name, entry?.args, t, entry?.status === 'running' && streaming)
                : pdfDownloadStep(name, entry?.args, t, entry?.status === 'running' && streaming);
    const title = step?.title || skillAwareLabel(t, entry || {}, sessionSkills) || documentStepTitle(name, t)
        || plainStepTitle(name, t, entry?.status === 'running' && streaming) || getToolLabel(name);
    const detail = step ? step.detail : (imageStepDetail(name, entry, result) ?? detailOf(displayArgs));
    const durationMs = (Number.isFinite(entry?.startTime) && Number.isFinite(entry?.endTime))
        ? (entry as ToolTimes).endTime - (entry as ToolTimes).startTime
        : null;
    const done = entry?.status === 'done';
    const nothing = done && foundNothing(result, entry?.resultPreview);
    const rawError = done && !nothing ? errorOf(result, entry?.resultPreview) : null;
    const error = rawError ? (memberSafeError(rawError) || (t ? t('chat_steps.failed_line', 'This step did not work') : 'This step did not work')) : null;
    let status: 'running' | 'interrupted' | 'failed' | 'empty' | 'done';
    if (entry?.status === 'running') status = streaming ? 'running' : 'interrupted';
    else if (nothing) status = 'empty';
    else status = error ? 'failed' : 'done';
    const outcome = status === 'empty' ? (t ? t('chat_steps.nothing_found', 'Nothing found') : 'Nothing found') : null;
    return { title, detail, status, error, outcome, durationMs };
}

/**
 * What the row shows behind its chevron: the call's arguments without the
 * model-facing `_` fields, and the result — the whole thing while the message
 * is live, the stored preview once it has been reloaded.
 *
 * The result loses its `_` fields too: those are the UI side channel (kb_search's
 * `_sources` repeats every chunk twice, as `content` and `preview`, next to the
 * `results` the model reads), and the server strips them before the model sees
 * the result (toolRound/toolContent.js). What is left is what the agent got. A
 * result made only of `_` fields is shown whole, so the pane is never empty.
 */
export function detailPayload(entry: ToolEntry | null | undefined, result: unknown) {
    const args = isPlainObject(entry?.args) ? withoutUnderscoreKeys(entry.args) : entry?.args;
    const out = result != null ? modelFacing(result) : (str(entry?.resultPreview) || null);
    return { args: args ?? null, result: out };
}

function withoutUnderscoreKeys(value: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('_')));
}

function modelFacing(result: NonNullable<unknown>): NonNullable<unknown> {
    if (!isPlainObject(result)) return result;
    // `hint` is the guidance a tool gives the model; the person never reads it, not even here.
    const kept = Object.fromEntries(Object.entries(withoutUnderscoreKeys(result)).filter(([k]) => k !== 'hint'));
    return Object.keys(kept).length > 0 ? kept : result;
}
