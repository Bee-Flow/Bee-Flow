/**
 * What a turn's prompt says about the files of earlier turns, when they are
 * read on demand (chatFiles.mts):
 *
 *   - `filesManifest`: one block, "Files in this conversation", in the turn's
 *     volatile system block. Built from the conversation's own rows, so it is
 *     the same text every turn until a file is added: deterministic order,
 *     no clock, no counts that move.
 *   - `historyStub`: the one line that stands where a file was attached.
 *   - `collapseEarlierFileReads`: an earlier read_file / view_image result in
 *     a stored agent history becomes a short note (direct chat never replays
 *     tool results).
 *   - `addImageToLatestUserMessage`: view_image's picture, on this turn's
 *     message only (a new object in the slot, never a mutation of a stored row).
 *   - `modelTakesTools`: whether this model can call the tools at all; a model
 *     that cannot keeps the old replay.
 */

import { createRequire } from 'node:module';
import { latestFiles, type ChatFile, type ImagePart, READ_FILE_TOOL_NAME, VIEW_IMAGE_TOOL_NAME, LEGACY_READ_TOOL_NAME } from './chatFiles.mts';
import { OFFICE_EDIT_TOOL_NAME, OFFICE_INSPECT_TOOL_NAME } from './officeFileRef.mts';

const nodeRequire = createRequire(import.meta.url);

const KIND_LABEL: Record<ChatFile['kind'], string> = {
    pdf: 'PDF', document: 'document', spreadsheet: 'spreadsheet', presentation: 'presentation', text: 'text', image: 'image', file: 'file',
};

export const MANIFEST_TITLE = 'Files in this conversation';

/** "30 pages" / "about 12k characters" / "". */
function sizeText(f: ChatFile): string {
    if (f.pages) return f.pages === 1 ? '1 page' : `${f.pages} pages`;
    if (f.chars) return f.chars < 1000 ? `${f.chars} characters` : `about ${Math.round(f.chars / 1000)}k characters`;
    return '';
}

/** One line of the list. */
function manifestLine(f: ChatFile, vision: boolean): string {
    const facts = [KIND_LABEL[f.kind], sizeText(f)].filter(Boolean).join(', ');
    if (f.kind === 'image') {
        const state = f.state === 'readable' && vision ? `readable with ${VIEW_IMAGE_TOOL_NAME}` : 'not viewable here';
        return `- ${f.name} (${facts}): ${state}.`;
    }
    const state = f.state === 'readable' ? `readable with ${READ_FILE_TOOL_NAME}`
        : f.state === 'partly' ? `partly readable (only its start and end were kept), with ${READ_FILE_TOOL_NAME}`
            : 'unavailable (its content could not be kept)';
    const gist = f.gist ? ` Starts: "${f.gist.split('"').join('\'')}"` : '';
    return `- ${f.name} (${facts}): ${state}.${gist}${officeNote(f)}`;
}

/** For a file whose own bytes are kept: that it can be looked into and changed as itself, and which version is the latest. */
function officeNote(f: ChatFile): string {
    if (!f.storageKey) return '';
    if (f.kind === 'pdf') return ` Its properties can be read and changed with ${OFFICE_INSPECT_TOOL_NAME} and ${OFFICE_EDIT_TOOL_NAME}.`;
    if (f.version && f.version > 1) {
        return ` Latest version: ${f.version}, changed in this chat (${OFFICE_INSPECT_TOOL_NAME} reads it; ${READ_FILE_TOOL_NAME} gives the text of the upload). Change it further with ${OFFICE_EDIT_TOOL_NAME}.`;
    }
    return ` The file itself is kept: ${OFFICE_INSPECT_TOOL_NAME} and ${OFFICE_EDIT_TOOL_NAME} work on it.`;
}

/**
 * The block that lists the earlier files and says how to read them, or ''
 * when there are none.
 */
export function filesManifest(files: ChatFile[], { vision = false }: { vision?: boolean } = {}): string {
    const latest = latestFiles(files);
    if (latest.length === 0) return '';
    const lines = latest.map(f => manifestLine(f, vision));
    const howTo = [`Their content is not repeated in the messages. When a question needs one, call ${READ_FILE_TOOL_NAME} with its name: \`pages\` for a page range such as "3-5", \`query\` for the pages about a subject, or neither for the start.`];
    if (vision && latest.some(f => f.kind === 'image' && f.state === 'readable')) howTo.push(`Call ${VIEW_IMAGE_TOOL_NAME} to look at an image again.`);
    howTo.push('Never ask the person to upload these files again; say so plainly when one is unavailable.');
    return `\n\n${MANIFEST_TITLE} (attached in earlier turns):\n${lines.join('\n')}\n${howTo.join(' ')}`;
}

/** The line that stands where a file was attached in an earlier turn. */
export function historyStub(name: string, type: unknown): string {
    const image = typeof type === 'string' && type.startsWith('image/');
    return `[${image ? 'Image' : 'File'} attached here: ${name} (see "${MANIFEST_TITLE}")]`;
}

interface ToolCallLike {
    id?: unknown;
    function?: { name?: unknown, arguments?: unknown };
}

interface HistoryMessageLike {
    role?: unknown;
    tool_calls?: unknown;
    tool_call_id?: unknown;
    content?: unknown;
}

/** The arguments of a stored tool call, parsed; {} when they are not JSON. */
function argsOf(raw: unknown): Record<string, unknown> {
    if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
    if (typeof raw !== 'string') return {};
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
    } catch { return {}; }
}

/** The short note an earlier file read leaves in a later turn. */
export function earlierReadNote(toolName: string, args: Record<string, unknown>): string {
    const name = typeof args.name === 'string' ? args.name : 'a file';
    if (toolName === VIEW_IMAGE_TOOL_NAME) return `[Earlier: looked at the image ${name}. Not repeated here; call ${VIEW_IMAGE_TOOL_NAME} again to see it.]`;
    const what = typeof args.pages === 'string' && args.pages ? `pages ${args.pages} of ${name}`
        : typeof args.query === 'string' && args.query ? `${name} for "${args.query}"` : name;
    return `[Earlier: read ${what}. The text is not repeated here; call ${READ_FILE_TOOL_NAME} again if you need it.]`;
}

type FileCall = { name: string, args: Record<string, unknown> };
const FILE_TOOL_NAMES = new Set([READ_FILE_TOOL_NAME, LEGACY_READ_TOOL_NAME, VIEW_IMAGE_TOOL_NAME]);

/** Remember the file-tool calls of one assistant message, by call id. */
function noteFileCalls(msg: HistoryMessageLike, calls: Map<string, FileCall>): void {
    for (const tc of (Array.isArray(msg.tool_calls) ? msg.tool_calls : []) as ToolCallLike[]) {
        const name = typeof tc?.function?.name === 'string' ? tc.function.name : '';
        if (typeof tc?.id !== 'string' || !FILE_TOOL_NAMES.has(name)) continue;
        calls.set(tc.id, { name: name === LEGACY_READ_TOOL_NAME ? READ_FILE_TOOL_NAME : name, args: argsOf(tc.function?.arguments) });
    }
}

/**
 * Replace, in `messages[0..end)`, the content of every tool result of an
 * earlier file read with its short note. Slots are replaced with new objects:
 * the stored rows the agent runtime shares with its durable history stay as
 * they are. Returns how many were collapsed.
 */
export function collapseEarlierFileReads(messages: unknown[], end: number = messages.length): number {
    const calls = new Map<string, FileCall>();
    let collapsed = 0;
    for (let i = 0; i < Math.min(end, messages.length); i++) {
        const msg = messages[i] as HistoryMessageLike | null;
        if (!msg || typeof msg !== 'object') continue;
        if (msg.role === 'assistant') noteFileCalls(msg, calls);
        const call = msg.role === 'tool' && typeof msg.tool_call_id === 'string' ? calls.get(msg.tool_call_id) : undefined;
        if (!call) continue;
        messages[i] = { ...msg, content: earlierReadNote(call.name, call.args) };
        collapsed++;
    }
    return collapsed;
}

interface UserMessageLike {
    role?: unknown;
    content?: unknown;
}

/**
 * Put view_image's picture on the latest user message of this turn's prompt.
 * The slot gets a new object, so a stored row that shares the old one is not
 * changed. Returns false when there is no user message.
 */
export function addImageToLatestUserMessage(messages: unknown[], part: ImagePart, name: string): boolean {
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i] as UserMessageLike | null;
        if (!msg || typeof msg !== 'object' || msg.role !== 'user') continue;
        const content = Array.isArray(msg.content) ? [...msg.content]
            : typeof msg.content === 'string' && msg.content ? [{ type: 'text', text: msg.content }] : [];
        content.push({ type: 'text', text: `[${VIEW_IMAGE_TOOL_NAME}: ${name}]` }, part);
        messages[i] = { ...msg, content };
        return true;
    }
    return false;
}

/**
 * Whether this model can call the file tools. EU GPT takes no client tools;
 * Claude and Mistral say per model in their catalogues; everything else is
 * offered tools today already.
 */
export function modelTakesTools(providerType: unknown, modelId: unknown): boolean {
    const type = typeof providerType === 'string' ? providerType.toLowerCase() : '';
    const model = typeof modelId === 'string' ? modelId : '';
    if (type === 'eugpt') return false;
    try {
        if (type === 'claude' && model) return (nodeRequire('../providers/claudeModels') as { describeClaudeModel: (m: string) => { tools?: boolean } }).describeClaudeModel(model).tools !== false;
        if (type === 'mistral' && model) return (nodeRequire('../providers/mistralModels') as { describeMistralModel: (m: string) => { tools?: boolean } }).describeMistralModel(model).tools !== false;
    } catch { return true; }
    return true;
}
