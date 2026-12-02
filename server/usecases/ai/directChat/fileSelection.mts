/**
 * What the person selected in the file panel beside the chat, for this turn.
 *
 * The client sends only `fileSelection: { name, version, items: [ref] }` (refs as the hit map names
 * them: "s2/7" a shape, "s4/bg" a whole slide). The server
 *   - finds the file by name among the conversation's own files and takes its LATEST version
 *     (a selection made on an older version is resolved against the newest, which an edit writes);
 *   - reads that version's bytes and builds the compact selection block ('pptx.selection' job);
 *     refs that name nothing there are dropped, with a note;
 *   - passes the block through the same Privacy Shield scan as a file's text (`scan`);
 *   - returns it for the per-turn (volatile) part of the prompt, with the rule that "this" means
 *     the selection, and the one-line stub plus refs the stored user message keeps.
 *
 * Only presentations are selectable for now; any other file gives no block. Dependencies are
 * injected; the defaults read storage and run the worker job.
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../../../core/documents/chatFiles.mts';
import { latestVersionOf, officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../../../core/documents/officeFileRef.mts';
import { readOwnFile, type OfficeStorage } from '../../../core/documents/officeFileVersions.mts';
import { officeEditLimits } from '../../../core/documents/ooxml/limits.mts';
import { previewFormatOf } from '../../../core/documents/preview/previewSource.mts';

const nodeRequire = createRequire(import.meta.url);

export interface FileSelectionInput {
    name: string;
    version: number;
    items: string[];
}

/** What the stored user message keeps: the refs (the chips in the history) and a one-line stub. */
export interface StoredFileSelection {
    name: string;
    version: number;
    items: string[];
    /** Role per ref ("title", "picture", "slide"), so a chip can say what it is. */
    roles: Record<string, string>;
    stub: string;
}

export interface DescribedSelection {
    text: string;
    known: string[];
    unknown: string[];
    roles: Record<string, string>;
}

export interface FileSelectionDeps {
    readBytes(key: string, userId: string): Promise<Buffer>;
    describe(bytes: Buffer, refs: string[], file: string): Promise<DescribedSelection>;
    /** The Privacy Shield scan of file text; `blocked` when the policy keeps it from the model. */
    scan(text: string, filename: string): Promise<{ text: string } | { blocked: true }>;
}

const SELECTABLE = new Set(['pptx', 'pptm']);

/** The slide number in a ref ("s4/7", "s4/bg"), or 0. */
function slideOf(ref: string): number {
    if (!ref.startsWith('s')) return 0;
    const slash = ref.indexOf('/');
    const n = Number(ref.slice(1, slash < 0 ? undefined : slash));
    return Number.isInteger(n) && n > 0 ? n : 0;
}

/** "slide 3" or "slides 2–4" for the refs. */
function slidesText(refs: readonly string[]): string {
    const slides = [...new Set(refs.map(slideOf).filter((n) => n > 0))].sort((a, b) => a - b);
    if (slides.length === 0) return '';
    const first = slides[0] as number;
    const last = slides[slides.length - 1] as number;
    return first === last ? `slide ${first}` : `slides ${first}–${last}`;
}

/** The line the stored user message keeps: "[Selection: Deck.pptx v3, 3 items on slides 2–4]". */
export function selectionStub(name: string, version: number, refs: readonly string[]): string {
    const where = slidesText(refs);
    const count = `${refs.length} ${refs.length === 1 ? 'item' : 'items'}`;
    return `[Selection: ${name} v${version}, ${count}${where ? ` on ${where}` : ''}]`;
}

function instruction(name: string, version: number): string {
    return `\n\n## Selected in the file panel\nThe person selected the objects below in "${name}" (version ${version}, the latest) and asks about them in this message. "This", "these" and "it" mean these objects. Change only these unless the person asks for more. Act right away, without first saying what you will do, then say in one line what you did.\n`;
}

function fileOf(input: FileSelectionInput, files: readonly ResolvedOfficeFile[]): ResolvedOfficeFile | null {
    const found = resolveOfficeFile({ name: input.name }, files);
    return 'file' in found ? found.file : null;
}

/** The block for the volatile prompt and the stored stub, or null when there is nothing to say. */
export async function resolveFileSelection(
    input: FileSelectionInput | null | undefined,
    ctx: { chatFiles: readonly ChatFile[] | null | undefined; userId: string },
    deps: FileSelectionDeps,
): Promise<{ block: string; stored: StoredFileSelection } | null> {
    if (!input || !Array.isArray(input.items) || input.items.length === 0) return null;
    const files = officeFilesOf([...(ctx.chatFiles ?? [])], ctx.userId);
    const file = fileOf(input, files);
    if (!file || file.kind !== 'office') return null;
    const format = file.format || previewFormatOf(file.name);
    if (!format || !SELECTABLE.has(format)) return null;
    const latest = Math.max(latestVersionOf(files, file.name), file.version);
    const described = await deps.describe(await deps.readBytes(file.storageKey, ctx.userId), input.items, `${file.name} v${latest} = latest`);
    const notes: string[] = [];
    if (input.version && input.version < latest) notes.push(`The selection was made on version ${input.version}; it is resolved against version ${latest}.`);
    if (described.unknown.length) notes.push(`Not in version ${latest}, left out: ${described.unknown.join(', ')}.`);
    const stored: StoredFileSelection = {
        name: file.name, version: latest, items: described.known, roles: described.roles,
        stub: selectionStub(file.name, latest, described.known),
    };
    let body = described.text;
    if (!described.known.length) body = 'None of the selected objects exists in the latest version; ask the person to select again.';
    else {
        const scanned = await deps.scan(body, file.name);
        body = 'blocked' in scanned
            ? 'What the selected objects contain is withheld by the privacy policy; work with their refs only.'
            : scanned.text;
    }
    const block = `${instruction(file.name, latest)}${[...notes, body].join('\n')}`;
    return { block, stored };
}

/** Storage and the worker job; `scan` comes from the turn (it needs the turn's shield and conversation). */
export function defaultFileSelectionDeps(scan: FileSelectionDeps['scan']): FileSelectionDeps {
    const storage = nodeRequire('../../../stores/storageStore.js') as OfficeStorage;
    const worker = nodeRequire('../../../core/documents/ooxml/worker.mts') as typeof import('../../../core/documents/ooxml/worker.mts');
    return {
        readBytes: (key, userId) => readOwnFile(key, userId, storage, officeEditLimits().maxFileBytes),
        describe: async (bytes, refs, file) => (await worker.runOoxmlJob({ handler: 'pptx.selection', buffer: bytes, args: { refs, file } })).result as DescribedSelection,
        scan,
    };
}
