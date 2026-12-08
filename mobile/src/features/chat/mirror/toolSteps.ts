// GENERATED from agent-hub/src/components/chat/MessageItem/toolSteps.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The step words that do not depend on the kind of file a tool works on: which calls of a turn get a row
 * (visibleToolHistory), and the plain sentence of a common step (plainStepTitle). The activity line under a
 * card reads only these, so a surface that shows it (the builders' waiting card) does not load the file-step
 * wording of ./chatToolCallDisplay.ts.
 */
import type { TranslateFn } from '@/core/i18n';
import { isPlainObject } from './stepText';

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
export interface ToolMessage {
    toolHistory?: unknown;
    toolResults?: unknown;
}

/**
 * The tools something else already shows: the thinking panel narrates one, the ask_user card is its own row, and every
 * tool that draws a surface (show_ui, the widget tools, show_visual) is the card it draws.
 */
const HIDDEN_TOOLS = new Set<string | undefined>([
    'sequentialthinking', 'ask_user', 'show_ui', 'show_visual',
    'show_forecast', 'show_table', 'show_chart', 'show_stats', 'show_record', 'show_list', 'show_comparison', 'show_timeline', 'show_gallery', 'show_calculator',
]);

/**
 * The template-fill tools: the form under the answer (TemplateFillCard) shows
 * what they did in the person's own terms, so they get a row only WHILE they
 * run, saying in plain words what the assistant is doing ("Filling in the
 * form · 4 fields"); once done, the form takes over.
 */
export const FILL_STEPS: Record<string, [key: string, fallback: string]> = {
    document_templates_list: ['doc_members.step_templates', 'Looking up templates'],
    template_fill_start: ['doc_members.step_start', 'Opening the template'],
    template_fill_set_values: ['doc_members.step_values', 'Filling in the form'],
    template_fill_status: ['doc_members.step_status', 'Checking what is filled in'],
    template_fill_finish: ['doc_members.step_finish', 'Finishing the document'],
};
export const isFillStep = (name: unknown): name is string => typeof name === 'string' && Object.hasOwn(FILL_STEPS, name);
const shown = (e: ToolEntry): boolean => !HIDDEN_TOOLS.has(e.name) && (!isFillStep(e.name) || e.status === 'running');

/**
 * The steps a chat takes most, as a plain sentence in the reader's language instead of the tool's own name
 * ("Agent Search", "Create Word Document"): what was done, and what is being done while it runs.
 */
const PLAIN_STEPS: Record<string, [done: string, doneFallback: string, doing: string, doingFallback: string]> = {
    agent_search: ['chat_steps.did.search', 'Searched the internet', 'chat_steps.doing.search', 'Searching the internet'],
    read_url: ['chat_steps.did.read_url', 'Read a web page', 'chat_steps.doing.read_url', 'Reading a web page'],
    web_screenshot: ['chat_steps.did.web_screenshot', 'Took a screenshot of a web page', 'chat_steps.doing.web_screenshot', 'Taking a screenshot of a web page'],
    browse_web: ['chat_steps.did.browse', 'Opened a website', 'chat_steps.doing.browse', 'Opening a website'],
    create_word_document: ['chat_steps.did.word', 'Made a Word document', 'chat_steps.doing.word', 'Making a Word document'],
    create_spreadsheet: ['chat_steps.did.excel', 'Made an Excel file', 'chat_steps.doing.excel', 'Making an Excel file'],
    create_presentation: ['chat_steps.did.slides', 'Made a presentation', 'chat_steps.doing.slides', 'Making a presentation'],
    create_document: ['chat_steps.did.document', 'Made a document', 'chat_steps.doing.document', 'Making a document'],
    generate_image: ['chat_steps.did.image', 'Made an image', 'chat_steps.doing.image', 'Making an image'],
    crop_image: ['chat_gallery.step_crop_done', 'Cropped an image', 'chat_gallery.step_crop_doing', 'Cropping an image'],
    memory_search: ['chat_steps.did.memory_search', 'Looked in memory', 'chat_steps.doing.memory_search', 'Looking in memory'],
    memory_remember: ['chat_steps.did.memory_remember', 'Remembered this', 'chat_steps.doing.memory_remember', 'Remembering this'],
    read_project_meeting: ['chat_steps.did.meeting', 'Read a meeting', 'chat_steps.doing.meeting', 'Reading a meeting'],
};

/** A plain sentence for a common step, or null for a tool that keeps its own name. `running`: said as going on. */
export function plainStepTitle(name: string | null | undefined, t: TranslateFn | null, running = false): string | null {
    if (!name || !Object.hasOwn(PLAIN_STEPS, name)) return null;
    const [done, doneFallback, doing, doingFallback] = PLAIN_STEPS[name] ?? ['', '', '', ''];
    const [key, fallback] = running ? [doing, doingFallback] : [done, doneFallback];
    return t ? t(key, fallback) : fallback;
}

/** `msg.toolHistory` minus the rows the card must not show. */
export function visibleToolHistory(msg: ToolMessage | null | undefined): ToolEntry[] {
    const history = Array.isArray(msg?.toolHistory) ? msg.toolHistory : [];
    return history.filter((e: ToolEntry) => isPlainObject(e) && shown(e));
}
