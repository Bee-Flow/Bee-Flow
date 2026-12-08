/**
 * What a turn's prompt says about the files of earlier turns, when they are
 * read on demand (chatFiles.mts):
 *
 *   - `filesManifest`: one block, "Files in this conversation", in the turn's
 *     volatile system block. Built from the conversation's own rows, so it is
 *     the same text every turn until a file is added: deterministic order,
 *     no clock, no counts that move. A file changed in this chat says what its
 *     last change was, a PDF made in it its checkable facts; the latest images
 *     made in the conversation are listed with their refs, so a later turn can
 *     put one into a file. Questions about a file's state are answered from
 *     these lines, a tool result or a fresh look, never from memory.
 *   - `collapseEarlierOfficeReads`: after office_edit stored a new version, the
 *     office_inspect results of that file earlier in the same turn become a
 *     one-line note (they describe the version before); so do its page pictures
 *     (pagePictures/promptPictures.mts).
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
import { pdfChangePath } from './pdfChangePath.mts';
import { latestFiles, type ChatFile, type ImagePart, READ_FILE_TOOL_NAME, VIEW_IMAGE_TOOL_NAME, LEGACY_READ_TOOL_NAME } from './chatFiles.mts';
import { OFFICE_EDIT_TOOL_NAME, OFFICE_INSPECT_TOOL_NAME } from './officeFileRef.mts';
import { isLibraryFileKey } from './libraryFileSource.mts';
import { collapseEarlierPagePictures } from './pagePictures/promptPictures.mts';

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
        const own = isLibraryFileKey(f.storageKey) ? ` The person's own saved picture, version ${f.version ?? 1}: ${OFFICE_EDIT_TOOL_NAME} changes it as its next version (not crop_image).` : '';
        return `- ${f.name} (${facts}): ${state}.${own}`;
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
    if (isLibraryFileKey(f.storageKey) && f.kind !== 'pdf') {
        return ` The person's own saved file, version ${f.version ?? 1} (the current one): ${READ_FILE_TOOL_NAME} gives its text, ${OFFICE_INSPECT_TOOL_NAME} looks into it, ${OFFICE_EDIT_TOOL_NAME} changes it.`;
    }
    if (f.kind === 'pdf') {
        const made = f.version && f.version > 1 ? ` Latest version: ${f.version}.` : '';
        const facts = f.facts ? ` Facts (v${f.version ?? 1}): ${f.facts}.` : '';
        return ` ${OFFICE_INSPECT_TOOL_NAME} looks into it; ${OFFICE_EDIT_TOOL_NAME} changes its pages and properties as its next version. ${pdfChangePath(f.name, f.built?.documentId)}${made}${facts}`;
    }
    if (f.version && f.version > 1) {
        const last = f.lastChange ? ` Last change (v${f.version}): ${f.lastChange}.` : '';
        const compare = f.kind === 'spreadsheet' ? ` (${OFFICE_INSPECT_TOOL_NAME} view "compare" checks against it)` : '';
        return ` Latest version: ${f.version}, changed in this chat (${OFFICE_INSPECT_TOOL_NAME} reads it; ${READ_FILE_TOOL_NAME} gives the text of the upload). Version 1 is the person's original${compare}. Change it further with ${OFFICE_EDIT_TOOL_NAME}.${last}`;
    }
    return ` The file itself is kept: ${OFFICE_INSPECT_TOOL_NAME} and ${OFFICE_EDIT_TOOL_NAME} work on it.`;
}

/** An image made in the conversation (generate_image, crop_image) with the ref a tool takes. */
export interface MadeImage { ref: string; name?: string }

/** Images listed in the files block, at most. */
export const MADE_IMAGES_LISTED = 5;

function madeImagesLine(images: readonly MadeImage[]): string {
    const latest = images.slice(-MADE_IMAGES_LISTED);
    if (!latest.length) return '';
    const list = latest.map((img) => `${img.ref}${img.name ? ` (${img.name.slice(0, 80)})` : ''}`).join(', ');
    return `\nImages made in this conversation (newest last; pass the ref as "image" to ${OFFICE_EDIT_TOOL_NAME}, or to crop_image; in a designed document write <img src="the ref">): ${list}.`;
}

/** Pictures listed in the files block, at most (attached ones). */
export const ATTACHED_PICTURES_LISTED = 5;

interface AttachmentLike { name?: unknown; type?: unknown }

/** The pictures the person attached, this message's and earlier ones, newest last, each name once. */
function attachedPictures(files: readonly ChatFile[], attached: unknown): string[] {
    const now = (Array.isArray(attached) ? attached as AttachmentLike[] : [])
        .filter((a) => a && typeof a.name === 'string' && a.name && typeof a.type === 'string' && a.type.startsWith('image/'))
        .map((a) => a.name as string);
    const earlier = files.filter((f) => f.kind === 'image' && f.state === 'readable').map((f) => f.name);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const name of [...now].reverse().map((n) => `${n} (this message)`).concat([...earlier].reverse())) {
        const key = name.toLowerCase().split(' (this message)')[0] as string;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(name);
    }
    return out.slice(0, ATTACHED_PICTURES_LISTED).reverse();
}

/** `listImages`: the turn offers list_images, the tool that gives an attached picture the ref a designed document takes. */
function attachedPicturesLine(files: readonly ChatFile[], attached: unknown, listImages: boolean): string {
    const list = attachedPictures(files, attached);
    const designed = listImages ? '; for a designed document take its ref from list_images' : '';
    return list.length ? `\nPictures the person attached (newest last; pass the name as "image" to ${OFFICE_EDIT_TOOL_NAME}: set_background, add_picture${designed}): ${list.join(', ')}.` : '';
}

/**
 * The block that lists the earlier files and says how to read them, or ''
 * when there are none; the pictures the person attached (this message's too) are listed with it.
 * `listImages`: whether the turn offers list_images (the pictures line names it only then).
 */
export function filesManifest(files: ChatFile[], { vision = false, images = [], attached = [], listImages = true }: { vision?: boolean; images?: readonly MadeImage[]; attached?: unknown; listImages?: boolean } = {}): string {
    const latest = latestFiles(files);
    const pictures = attachedPicturesLine(files, attached, listImages);
    if (latest.length === 0) return pictures ? `\n${pictures}` : '';
    const lines = latest.map(f => manifestLine(f, vision));
    const howTo = [`Their content is not repeated in the messages. When a question needs one, call ${READ_FILE_TOOL_NAME} with its name: \`pages\` for a page range such as "3-5", \`query\` for the pages about a subject, or neither for the start.`];
    if (vision && latest.some(f => f.kind === 'image' && f.state === 'readable')) howTo.push(`Call ${VIEW_IMAGE_TOOL_NAME} to look at an image again.`);
    howTo.push('Never ask the person to upload these files again; say so plainly when one is unavailable.');
    howTo.push('Answer what a file now holds or whether it matches only from these lines, a tool result or a fresh look (look when they do not cover it); never ask the person to check.');
    howTo.push('Never write a link to a file: its card is the file.');
    return `\n\n${MANIFEST_TITLE} (attached in earlier turns):\n${lines.join('\n')}\n${howTo.join(' ')}${madeImagesLine(images)}${pictures}`;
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

/**
 * After office_edit stored a new version of a file, the office_inspect results of that file
 * earlier in `messages` (this turn's prompt copy) become a one-line note: they describe the
 * version before. An inspect without a file name means the only file. Slots get new objects.
 */
export function collapseEarlierOfficeReads(messages: unknown[], name: string): number {
    const calls = new Map<string, Record<string, unknown>>();
    let collapsed = 0;
    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i] as HistoryMessageLike | null;
        if (!msg || typeof msg !== 'object') continue;
        if (msg.role === 'assistant') noteInspectCalls(msg, calls);
        const args = msg.role === 'tool' && typeof msg.tool_call_id === 'string' ? calls.get(msg.tool_call_id) : undefined;
        if (!args || !readsFile(args, name) || (typeof msg.content === 'string' && msg.content.startsWith('[Earlier:'))) continue;
        const view = typeof args.view === 'string' ? args.view : 'overview';
        messages[i] = { ...msg, content: `[Earlier: looked into ${name} (view ${view}). The file has changed since; call ${OFFICE_INSPECT_TOOL_NAME} again if you need it.]` };
        collapsed++;
    }
    return collapsed;
}

/** Remember the office_inspect calls of one assistant message, by call id. */
function noteInspectCalls(msg: HistoryMessageLike, calls: Map<string, Record<string, unknown>>): void {
    for (const tc of (Array.isArray(msg.tool_calls) ? msg.tool_calls : []) as ToolCallLike[]) {
        if (typeof tc?.id === 'string' && tc.function?.name === OFFICE_INSPECT_TOOL_NAME) calls.set(tc.id, argsOf(tc.function.arguments));
    }
}

/** Whether an office_inspect call read the file `name` (a call without a name means the only file). */
function readsFile(args: Record<string, unknown>, name: string): boolean {
    const file = args.file as { name?: unknown } | string | undefined;
    const fileName = typeof file === 'string' ? file : typeof file?.name === 'string' ? file.name : '';
    return !fileName || fileName.toLowerCase() === name.toLowerCase();
}

/** Tools whose result card is a new version of a file of the conversation (an edit, a version taken back, a rebuild, a made PDF). */
export const VERSION_TOOLS: ReadonlySet<string> = new Set([
    OFFICE_EDIT_TOOL_NAME, 'undo_file_change', 'document_download', 'create_word_document', 'create_spreadsheet', 'create_presentation',
]);

/**
 * The file name and storage key of the version a tool result stored, or null. A PDF download that stored nothing (a
 * render worse than the delivered PDF or past the render limit: `delivered: false`; a document unchanged since its PDF:
 * `unchanged: true`) may hand the card of the version that stays again; that card is no new version.
 */
export function storedVersionOf(r: { _toolName?: unknown; _toolResult?: unknown }): { name: string; storageKey: string | null } | null {
    if (typeof r._toolName !== 'string' || !VERSION_TOOLS.has(r._toolName) || !r._toolResult || typeof r._toolResult !== 'object') return null;
    const result = r._toolResult as { delivered?: unknown; unchanged?: unknown; file?: { officeOf?: { name?: unknown; storageKey?: unknown } } };
    if (result.delivered === false || result.unchanged === true) return null;
    const of = result.file?.officeOf;
    if (typeof of?.name !== 'string' || !of.name) return null;
    return { name: of.name, storageKey: typeof of.storageKey === 'string' ? of.storageKey : null };
}

/** collapseEarlierOfficeReads and collapseEarlierPagePictures for every result of a tool round that stored a version of a file. */
export function collapseAfterOfficeEdits(messages: unknown[], results: ReadonlyArray<{ _toolName?: unknown; _toolResult?: unknown }>): number {
    let collapsed = 0;
    for (const r of results) {
        const name = storedVersionOf(r)?.name;
        if (name) collapsed += collapseEarlierOfficeReads(messages, name) + collapseEarlierPagePictures(messages, name);
    }
    return collapsed;
}
