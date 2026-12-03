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
import { documentStepTitle, isDocumentStep, isSkillStep, skillStepTitle } from './documentSteps';
import { isOfficeStep, officeStepRow } from './officeSteps';
import { pdfDownloadStep } from './pdfDownloadStep';
import { steeredLine } from './steeredStep';
import { isPlainObject, say as sayWith, str } from './stepText';
import { errorOf, foundNothing, memberSafeError, missingOf } from './toolFailure';

export { errorOf };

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
    const say = (key: string, fallback: string, vars: Record<string, string>) => sayWith(t, key, fallback, vars);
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
    const running = entry?.status === 'running' && streaming;
    const displayArgs = fileStepArgs(name, entry?.args, result, entry?.filename);
    const step = isFillStep(name) ? fillStepRow(name, entry?.args, t)
        : isFileStep(name) ? fileStepRow(name, displayArgs, t)
            : isOfficeStep(name) ? officeStepRow(name, entry?.args, result, t, running)
                : pdfDownloadStep(name, entry?.args, t, running);
    const title = startCapital(step?.title || skillAwareLabel(t, entry || {}, sessionSkills) || skillStepTitle(name, t, running) || documentStepTitle(name, entry?.args, t)
        || plainStepTitle(name, t, running) || getToolLabel(name));
    // A document or skill call says what it did in its title; its slot, snippet or ids say nothing more to a reader.
    const detail = step ? step.detail : (isDocumentStep(name) || isSkillStep(name) ? '' : imageStepDetail(name, entry, result) ?? detailOf(displayArgs));
    const durationMs = (Number.isFinite(entry?.startTime) && Number.isFinite(entry?.endTime))
        ? (entry as ToolTimes).endTime - (entry as ToolTimes).startTime
        : null;
    const done = entry?.status === 'done';
    // A refusal that steered the assistant, or a PDF render that kept the delivered version: one calm line, no failure.
    const steered = done ? steeredLine(entry, result, t) : null;
    if (steered) return { title: steered, detail: '', status: 'steered' as const, error: null, outcome: null, durationMs };
    const nothing = done && foundNothing(result, entry?.resultPreview);
    const reason = done && !nothing ? failureOf(entry, result) : null;
    const error = reason === null ? null : reasonForMember(reason, t);
    let status: 'running' | 'interrupted' | 'failed' | 'empty' | 'done' | 'steered';
    if (entry?.status === 'running') status = streaming ? 'running' : 'interrupted';
    else if (nothing) status = 'empty';
    else status = error ? 'failed' : 'done';
    const outcome = status === 'empty' ? sayWith(t, 'chat_steps.nothing_found', 'Nothing found') : null;
    return { title, detail, status, error, outcome, durationMs };
}

/** Why the step failed ('' when only the stored verdict says so), or null when it did not. */
function failureOf(entry: ToolEntry | null | undefined, result: unknown): string | null {
    const reason = errorOf(result, entry?.resultPreview);
    if (reason !== null) return reason;
    return entry?.failed === true ? '' : null;
}

/**
 * The reason a member reads: a file or thing that was not there in their own words ("Could not find Offer.pdf"), a
 * plain statement of what happened, else one plain sentence of ours.
 */
function reasonForMember(reason: string, t: TranslateFn | null): string {
    const missing = missingOf(reason);
    if (missing?.name) return sayWith(t, 'chat_file_steps.not_found', 'Could not find {name}', { name: missing.name });
    if (missing?.file) return sayWith(t, 'chat_file_steps.not_found_any', 'Could not find the file');
    return (!missing && memberSafeError(reason)) || sayWith(t, 'chat_steps.failed_line', 'This step did not work');
}

/** A step's title starts with a capital, unless it starts with a file's name ("brief.docx naast de chat geopend"). */
export function startCapital(title: string): string {
    const first = title.split(' ')[0] ?? '';
    const c = first.charAt(0);
    if (!c || first.includes('.') || c === c.toUpperCase()) return title;
    return c.toUpperCase() + title.slice(1);
}

/** The file a step was about, lower case, or null: what a later step on the same file is matched by (stepRecovery). */
export function stepFileOf(entry: ToolEntry | null | undefined): string | null {
    const a = isPlainObject(entry?.args) ? entry.args : {};
    const named = isPlainObject(a.file) ? str(a.file.name) : str(a.file);
    const file = named || str(a.name) || str(a.saveAs) || str(entry?.filename);
    return file ? file.toLowerCase() : null;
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
