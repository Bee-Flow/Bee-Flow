/**
 * The chat tools that look into and change a file the person gave the chat, keeping THEIR file:
 *
 *   office_inspect { file: { name?, version? }, view, sheet?, range?, from?, slides?, refs?, fields?, cursor? }
 *   office_edit    { file: { name?, version? }, operations: [...], saveAs?, acknowledge?, outsideSelection? }
 *
 * office_edit answers the model with { note?, version, madeFrom, applied: [{ i, op, refs?, summary }],
 * after: [lines of the changed objects], warnings: [{ ref, kind, detail }], notChanged, look? }; the
 * version's card goes to the chat in `file` and is left out of what the model reads
 * (usecases/ai/directChat/toolExec.js). An `image` field of an operation is resolved and
 * prepared here (./officeFileImages.mts), never in the engine.
 *
 * Both run inside Bee Flow on the kept original (core/documents/ooxml/, pdfMeta.mts,
 * exifFacts.mts); nothing goes to another service. An edit never overwrites anything: it stores
 * a new version under the person's own prefix and answers with its card (`file`, carrying
 * `officeOf`), which the chat shows under the reply; within one turn the newest version of a
 * name replaces the earlier card (core/agentRuntime/generatedFiles.mts).
 *
 * Who may read what: only the files of this conversation (`chatFiles`) and of this turn
 * (`officeFiles`), and of those only keys under users/<caller>/. An incognito chat stores
 * nothing, so an edit there is refused. The caps (OFFICE_EDIT_MAX_OPS, OFFICE_INSPECT_*,
 * OFFICE_EDIT_MAX_VERSIONS, OFFICE_EDIT_MAX_FILE_BYTES) are enforced here. The source of every
 * edit passes the upload guard's malware check (UPLOAD_AV_HOOK) before a version is stored.
 *
 * In a turn with a selection, an edit must touch what the person selected (./officeEditGuards.mts).
 *
 * Results are ordinary tool results: the chat's tool-result privacy step reads them (both tools
 * classify as 'internal', core/privacy/orgShield.js classifyToolClass).
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { applyEdit, checkOperations, type EditDeps, type Operation } from '../core/documents/officeEdit.mts';
import { latestVersionOf, latestVersionOfLine, lineOf, officeFilesOf, OFFICE_EDIT_TOOL_NAME, OFFICE_INSPECT_TOOL_NAME, resolveOfficeFile, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import {
    filesOfTurn, OfficeFileUnavailable, readOwnFile, rememberVersion, sha256, storeVersion, versionCard, type OfficeStorage, type OfficeTurnFiles,
} from '../core/documents/officeFileVersions.mts';
import { inspectFile, type InspectDeps } from '../core/documents/officeInspect.mts';
import { isOfficeFileError } from '../core/documents/ooxml/errors.mts';
import { exceeds, officeEditLimits } from '../core/documents/ooxml/limits.mts';
import { OOXML_HANDLERS, runOoxmlJob } from '../core/documents/ooxml/worker.mts';
import { editAnswer, withNewParagraphIds } from './officeEditAnswer.mts';
import { checkSelection, lookHint, withSelectionSheet } from './officeEditGuards.mts';
import { defaultOfficeImageDeps, withResolvedImages, type OfficeImageDeps } from './officeFileImages.mts';
import { formatFamily, officeToolDefinitions } from './officeFileToolDefs.mts';
import { executeShowFile, SHOW_FILE_TOOL_NAME } from './showFileTool.mts';

const nodeRequire = createRequire(import.meta.url);

export { OFFICE_EDIT_TOOL_NAME, OFFICE_INSPECT_TOOL_NAME, officeToolDefinitions };
export const OFFICE_TOOL_NAMES: ReadonlySet<string> = new Set([OFFICE_INSPECT_TOOL_NAME, OFFICE_EDIT_TOOL_NAME]);

export interface OfficeToolContext {
    userId?: string | null;
    incognito?: boolean;
    /** The earlier files of this conversation (core/documents/chatFiles.mts). */
    chatFiles?: ChatFile[] | null;
    /** What this turn adds: its uploads, its stored versions, the per-file queue. */
    officeFiles?: OfficeTurnFiles | null;
    /** For a picture named in an edit: this message's attachments and the conversation's image shelf. */
    attachments?: unknown;
    conversationId?: string | null;
}

export interface OfficeToolDeps extends InspectDeps, EditDeps {
    storage: OfficeStorage;
    scan(bytes: Buffer): Promise<{ clean: boolean; signature?: string }>;
    limits: InspectDeps['limits'] & { maxOps: number; maxVersions: number; maxFileBytes: number };
    /** Pictures named in operations (resolved with the caller's access, re-encoded); the real ones by default. */
    images?: OfficeImageDeps;
    /** Start the preview of a stored version for the file panel, never waited for (core/documents/preview/previewSource.mts). */
    warmPreview?: (input: { bytes: Buffer; format: string; ownerPrefix: string }) => void;
}

type Result = Record<string, unknown>;

/** The real dependencies, read when a call needs them. */
export function defaultOfficeToolDeps(): OfficeToolDeps {
    const pdf = nodeRequire('../core/documents/pdfMeta.mts') as typeof import('../core/documents/pdfMeta.mts');
    const exif = nodeRequire('../core/media/exifFacts.mts') as typeof import('../core/media/exifFacts.mts');
    const limits = officeEditLimits();
    return {
        runJob: (request) => runOoxmlJob(request),
        hasHandler: (name) => Object.hasOwn(OOXML_HANDLERS, name),
        readPdfMetadata: (bytes) => pdf.readPdfMetadata(bytes),
        readImageFacts: (bytes, options) => exif.readImageFacts(bytes, options),
        setPdfProperties: (bytes, args) => pdf.setPdfProperties(bytes, args),
        removePdfPersonalInfo: (bytes) => pdf.removePdfPersonalInfo(bytes),
        pdfLayout: async (bytes) => String(await (await import('../core/documents/pagePictures/job.mts')).runPagePicturesJob('pages.layout', bytes)),
        storage: nodeRequire('../stores/storageStore') as OfficeStorage,
        scan: (bytes) => (nodeRequire('../middleware/uploadGuard') as { scanBuffer: OfficeToolDeps['scan'] }).scanBuffer(bytes),
        limits,
        warmPreview: (input) => {
            const preview = nodeRequire('../core/documents/preview/previewSource.mts') as typeof import('../core/documents/preview/previewSource.mts');
            const { bestEffort } = nodeRequire('../utils/bestEffort') as { bestEffort: (label: string, e: unknown) => void };
            preview.warmPreview(input, preview.defaultOfficeRenderer(), (err) => bestEffort('integrations/officeFileTools preview', err));
        },
    };
}

/** What to do when a file is too much for one job. */
const SMALLER = ' Try again with a smaller range or fewer operations per call.';

const failure = (err: unknown): Result => {
    if (isOfficeFileError(err) && (err.code === 'timeout' || (err.code === 'too_large' && err.detail === 'memory ceiling'))) return { error: `${err.message}${SMALLER}` };
    if (err instanceof OfficeFileUnavailable || isOfficeFileError(err)) return { error: (err as Error).message };
    if (err instanceof Error && err.name === 'PdfMetaError') return { error: err.message };
    const { bestEffort } = nodeRequire('../utils/bestEffort') as { bestEffort: (label: string, e: unknown) => void };
    bestEffort('integrations/officeFileTools', err);
    return { error: 'Working on this file failed.' };
};

function filesFor(ctx: OfficeToolContext, userId: string): ResolvedOfficeFile[] {
    return officeFilesOf(filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId), userId);
}

const argsOf = (raw: unknown): Result => (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Result : {});

/** office_inspect. Never throws. */
export async function executeOfficeInspect(raw: unknown, ctx: OfficeToolContext, deps: OfficeToolDeps = defaultOfficeToolDeps()): Promise<Result> {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to open a file.' };
    const args = argsOf(raw);
    const found = resolveOfficeFile(args.file, filesFor(ctx, userId));
    if ('error' in found) return found;
    try {
        const bytes = await readOwnFile(found.file.storageKey, userId, deps.storage, deps.limits.maxFileBytes);
        return await inspectFile(found.file, bytes, args, deps);
    } catch (err) {
        return failure(err);
    }
}

/** The name a copy is saved under: `saveAs` with the file's own extension, else the file's name. */
function targetName(file: ResolvedOfficeFile, saveAs: unknown): string {
    if (typeof saveAs !== 'string' || !saveAs.trim()) return file.name;
    const base = saveAs.trim().split('/').pop()?.split('\\').pop() || file.name;
    const dot = file.name.lastIndexOf('.');
    const ext = dot > 0 ? file.name.slice(dot).toLowerCase() : '';
    return ext && !base.toLowerCase().endsWith(ext) ? `${base}${ext}` : base;
}

const ackOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);

/** The name and the latest version the edit's copy is stored under, or why it cannot be. */
function targetOf(file: ResolvedOfficeFile, args: Result, ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps): { name: string; latest: number; line: string } | { error: string } {
    const name = targetName(file, args.saveAs);
    const all = filesFor(ctx, ctx.userId);
    if (name !== file.name && latestVersionOf(all, name) > 0) return { error: `This conversation already has a file called "${name}". Choose another name, or leave saveAs out to make a new version of "${file.name}".` };
    // A new name continues the file's line: the numbers go on, and the upload stays its version 1.
    const line = lineOf(file);
    const latest = latestVersionOfLine(all, line);
    if (exceeds(latest, deps.limits.maxVersions)) {
        return { error: `"${name}" already has ${latest - 1} changed versions in this conversation, the most that are kept for one file. Start a new conversation with the latest version to change it further.` };
    }
    return { name, latest, line };
}

/** The engine's work on the bytes, then the selection rule; the outcome, or a result to answer with. */
async function changed(job: { file: ResolvedOfficeFile; bytes: Buffer; ops: Operation[]; args: Result }, ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps) {
    const { file, bytes, ops, args } = job;
    const caller = { userId: ctx.userId, incognito: ctx.incognito === true, attachments: ctx.attachments, chatFiles: ctx.chatFiles ?? [], conversationId: ctx.conversationId ?? null };
    const selection = ctx.officeFiles?.selection?.() ?? null;
    const prepared = await withResolvedImages(withSelectionSheet(ops, file, selection), caller, deps.images ?? defaultOfficeImageDeps());
    if ('error' in prepared) return { result: { error: prepared.error, stored: false } };
    const outcome = await applyEdit(file, bytes, prepared.ops, ackOf(args.acknowledge), deps);
    if (outcome.ok === false) return { result: { error: outcome.errors.map((e) => e.message).join(' '), errors: outcome.errors.map((e) => ({ i: e.i })), stored: false } };
    const scope = checkSelection({ file, ops: prepared.ops, outcome, outsideSelection: args.outsideSelection === true }, selection);
    if (scope.ok === false) return { result: { error: scope.error, stored: false } };
    const said = editAnswer(outcome);
    const answer = outcome.bytes && formatFamily(file.format || file.name) === 'docx' ? withNewParagraphIds(said, prepared.ops, sha256(bytes), sha256(outcome.bytes)) : said;
    return { outcome, answer, note: scope.note };
}

async function editOne(file: ResolvedOfficeFile, args: Result, ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps): Promise<Result> {
    const checked = checkOperations(args.operations, deps.limits.maxOps);
    if ('error' in checked) return checked;
    const target = targetOf(file, args, ctx, deps);
    if ('error' in target) return target;
    const bytes = await readOwnFile(file.storageKey, ctx.userId, deps.storage, deps.limits.maxFileBytes);
    if (!(await deps.scan(bytes)).clean) return { error: 'This file did not pass the malware check, so it is not changed here.' };
    const done = await changed({ file, bytes, ops: checked.ops, args }, ctx, deps);
    if ('result' in done) return done.result;
    const { outcome, answer, note } = done;
    if (!outcome.bytes) return { ...answer.model, stored: false, note: 'Nothing in the file needed changing, so no new version was stored.' };
    const { name, line } = target;
    const version = target.latest + 1;
    const kept = await storeVersion({ userId: ctx.userId, name, bytes: outcome.bytes, format: outcome.format }, deps.storage);
    deps.warmPreview?.({ bytes: outcome.bytes, format: outcome.format, ownerPrefix: `users/${ctx.userId}/` });
    const card = versionCard({ name, version, derivedFrom: { name: file.name, version: file.version }, key: kept.key, url: kept.url, format: outcome.format, bytes: outcome.bytes, changed: answer.changed, summary: answer.lastChange, line });
    rememberVersion(ctx.officeFiles, card, filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId), ctx.userId);
    const look = lookHint(file, outcome, ctx.officeFiles?.pagesViewable?.());
    return { ...(note ? { note } : {}), file: card, version, madeFrom: `${file.name} v${file.version}`, ...answer.model, ...(look ? { look } : {}) };
}

/** office_edit. Never throws. Edits of one file in one turn run one after the other. */
export async function executeOfficeEdit(raw: unknown, ctx: OfficeToolContext, deps: OfficeToolDeps = defaultOfficeToolDeps()): Promise<Result> {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to change a file.' };
    if (ctx.incognito) return { error: 'An incognito chat keeps nothing, so a changed copy of the file cannot be stored here. The person can make this change in a normal chat.' };
    const args = argsOf(raw);
    const first = resolveOfficeFile(args.file, filesFor(ctx, userId));
    if ('error' in first) return first;
    const run = async (): Promise<Result> => {
        // Resolved again in the queue: an edit before this one may have stored a newer version.
        const again = resolveOfficeFile(args.file, filesFor(ctx, userId));
        if ('error' in again) return again;
        try {
            return await editOne(again.file, args, { ...ctx, userId }, deps);
        } catch (err) {
            return failure(err);
        }
    };
    return ctx.officeFiles ? ctx.officeFiles.serialise(lineOf(first.file), run) : run();
}

/** The dispatcher's entry (integrations/toolFamilies.js); show_file opens a file beside the chat (./showFileTool.mts). */
export function executeOfficeFileTool(toolName: string, args: unknown, ctx: OfficeToolContext): Promise<Result> {
    if (toolName === SHOW_FILE_TOOL_NAME) return Promise.resolve(executeShowFile(args, ctx, defaultOfficeToolDeps().storage));
    return toolName === OFFICE_EDIT_TOOL_NAME ? executeOfficeEdit(args, ctx) : executeOfficeInspect(args, ctx);
}
