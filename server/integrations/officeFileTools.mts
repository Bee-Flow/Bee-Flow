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
 * A PDF's pages change with replace_pages / insert_pages / delete_pages / move_pages / rotate_pages
 * (core/documents/pdfPages.mts); an operation's `source` is read with the caller's access (./officePdfSources.mts), and a
 * version whose pages were replaced is checked against the version before on those pages (./officePdfPageCheck.mts).
 *
 * Every argument that names a place takes the ref form the selection block and the views print ("p:<id>", "s2/7",
 * "Data!B2"); ../core/documents/ooxml/opRefs.mts rewrites it into the engine's form first.
 *
 * In a turn with a selection, every operation stays inside what the person selected, and replace_picture needs
 * a picture they selected or asked to replace (./officeEditGuards.mts). All edits of one file in one turn make ONE
 * version (./officeTurnVersion.mts); undo_file_change takes it back (./undoFileChangeTool.mts).
 *
 * Results are ordinary tool results: the chat's tool-result privacy step reads them (both tools
 * classify as 'internal', core/privacy/orgShield.js classifyToolClass).
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { applyEdit, checkOperations, type EditDeps, type EditDone, type Operation } from '../core/documents/officeEdit.mts';
import { latestVersionOf, latestVersionOfLine, lineOf, newestOfLine, officeFilesOf, OFFICE_EDIT_TOOL_NAME, OFFICE_INSPECT_TOOL_NAME, resolveOfficeFile, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import {
    filesOfTurn, OfficeFileUnavailable, readOwnFile, sha256, versionCard, type OfficeStorage, type OfficeTurnFiles,
} from '../core/documents/officeFileVersions.mts';
import { COPIED_NOTE, DRIVE_NOTES, writeFileVersion } from '../core/documents/fileVersionWriter.mts';
import { parseLibraryFileKey } from '../core/documents/libraryFileSource.mts';
import { inspectFile, type InspectDeps } from '../core/documents/officeInspect.mts';
import { isOfficeFileError } from '../core/documents/ooxml/errors.mts';
import { normaliseOpRefs } from '../core/documents/ooxml/opRefs.mts';
import { exceeds, officeEditLimits } from '../core/documents/ooxml/limits.mts';
import { OOXML_HANDLERS, runOoxmlJob } from '../core/documents/ooxml/worker.mts';
import { compareView } from './officeCompareView.mts';
import { editAnswer, problemsLine, withNewParagraphIds } from './officeEditAnswer.mts';
import { wordPageFacts, type PageFactsInput } from './officePageFacts.mts';
import { checkPictureOps, checkSelection, lookHint, withSelectionSheet } from './officeEditGuards.mts';
import { keepTurnVersion, replaceTurnFile, turnSummary, turnVersionOf } from './officeTurnVersion.mts';
import { defaultOfficeImageDeps, withResolvedImages, type OfficeImageDeps } from './officeFileImages.mts';
import { formatFamily, officeToolDefinitions } from './officeFileToolDefs.mts';
import { localCellLines, personLanguage } from './officeNotation.mts';
import { executeShowFile, SHOW_FILE_TOOL_NAME } from './showFileTool.mts';
import { executeUndoFileChangeAsync, UNDO_FILE_CHANGE_TOOL_NAME } from './undoFileChangeTool.mts';
import { steered } from '../core/tools/toolOutcome.mts';
import { pdfSourceLoader, type PdfSourceDeps } from './officePdfSources.mts';
import { pdfPageCheck, type PageText } from './officePdfPageCheck.mts';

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
    /** The chat request (the person's languages). */
    req?: unknown;
    /** The documents the chat may use this turn (core/documents/aiDocumentScope.js): a PDF page operation's source. */
    documentScope?: { has(id: string): boolean } | null;
    userOrgId?: string | null;
}

export interface OfficeToolDeps extends InspectDeps, EditDeps {
    storage: OfficeStorage;
    scan(bytes: Buffer): Promise<{ clean: boolean; signature?: string }>;
    limits: InspectDeps['limits'] & { maxOps: number; maxVersions: number; maxFileBytes: number };
    /** Pictures named in operations (resolved with the caller's access, re-encoded); the real ones by default. */
    images?: OfficeImageDeps;
    /** Start the preview of a stored version for the file panel, never waited for (core/documents/preview/previewSource.mts). */
    warmPreview?: (input: { bytes: Buffer; format: string; ownerPrefix: string }) => void;
    /** The person's language, for the numbers of Excel cell lines (./officeNotation.mts); absent = as stored. */
    language?(ctx: OfficeToolContext): Promise<string>;
    /** The pages of a changed Word document (./officePageFacts.mts); the real converter's by default. */
    pageFacts?(input: PageFactsInput): Promise<string | null>;
    /** The documents and library files a PDF page operation copies pages from; the real ones by default. */
    pdfSources?: PdfSourceDeps;
    /** The text of some pages of a PDF, for the check of replaced pages; pdf.js by default. */
    pdfPageText?: PageText;
}

type Result = Record<string, unknown>;

/** What changed() hands back: a result to answer with, or the engine's outcome with its answer. */
type Changed = { result: Result } | { outcome: EditDone; answer: ReturnType<typeof editAnswer>; note: string | undefined };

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
        language: (ctx) => personLanguage(ctx),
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

/** The file a call names; without a name, the file the person selected in the panel this turn. */
function fileFor(raw: unknown, ctx: OfficeToolContext, userId: string) {
    const files = filesFor(ctx, userId);
    const resolved = resolveOfficeFile(raw, files, ctx.officeFiles?.selection?.()?.name);
    if ('error' in resolved || argsOf(raw).version != null) return resolved;
    return { file: newestOfLine(files, lineOf(resolved.file)) ?? resolved.file };
}

const argsOf = (raw: unknown): Result => (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Result : {});

/** office_inspect. Never throws. */
export async function executeOfficeInspect(raw: unknown, ctx: OfficeToolContext, deps: OfficeToolDeps = defaultOfficeToolDeps()): Promise<Result> {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to open a file.' };
    const args = argsOf(raw);
    const files = filesFor(ctx, userId);
    const found = resolveOfficeFile(args.file, files, ctx.officeFiles?.selection?.()?.name);
    if ('error' in found) return found;
    try {
        if (args.view === 'compare') return await compareView(found.file, args, files, userId, deps);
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

/** The name and the latest version the edit's copy is stored under, or why it cannot be. A later edit in the same turn keeps the turn's version. */
function targetOf(file: ResolvedOfficeFile, args: Result, ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps): { name: string; latest: number; line: string } | { error: string } {
    const name = targetName(file, args.saveAs);
    const all = filesFor(ctx, ctx.userId);
    if (name !== file.name && latestVersionOf(all, name) > 0) return { error: `This conversation already has a file called "${name}". Choose another name, or leave saveAs out to make a new version of "${file.name}".` };
    // A new name continues the file's line: the numbers go on, and the upload stays its version 1.
    const line = lineOf(file);
    const thisTurn = turnVersionOf(ctx.officeFiles, line);
    if (file.version < latestVersionOfLine(all, line)) {
        return { error: `"${file.name}" has a newer version. Omit file.version to edit the latest version, or restore the older version first.` };
    }
    if (thisTurn) return { name, latest: thisTurn.version - 1, line };
    const latest = latestVersionOfLine(all, line);
    if (exceeds(latest, deps.limits.maxVersions)) {
        return { error: `"${name}" already has ${latest - 1} changed versions in this conversation, the most that are kept for one file. Start a new conversation with the latest version to change it further.` };
    }
    return { name, latest, line };
}

/** The person's selection of this turn, and a replace_picture the person did not ask for. */
function selectionOf(ops: Operation[], file: ResolvedOfficeFile, ctx: OfficeToolContext) {
    const turn = ctx.officeFiles;
    const selection = turn?.selection?.() ?? null;
    return { selection, refused: checkPictureOps(ops, file, selection, turn?.message?.()) };
}

/** The deps of a PDF edit: its page operations read their `source` with this caller's access (./officePdfSources.mts). */
function withPdfSource(ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps): EditDeps {
    const input = { userId: ctx.userId, files: filesFor(ctx, ctx.userId), scope: ctx.documentScope ?? null, orgId: ctx.userOrgId ?? null, storage: deps.storage, maxFileBytes: deps.limits.maxFileBytes };
    return { ...deps, pdfSource: pdfSourceLoader(input, deps.pdfSources) };
}

/** The engine's work on the bytes, then the selection rules; the outcome, or a result to answer with. */
async function changed(job: { file: ResolvedOfficeFile; bytes: Buffer; ops: Operation[]; args: Result }, ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps): Promise<Changed> {
    const { file, bytes, args } = job;
    const family = formatFamily(file.format || file.name);
    const ops = normaliseOpRefs(family === 'pdf' ? null : family, job.ops);
    const caller = { userId: ctx.userId, incognito: ctx.incognito === true, attachments: ctx.attachments, chatFiles: ctx.chatFiles ?? [], conversationId: ctx.conversationId ?? null };
    const { selection, refused } = selectionOf(ops, file, ctx);
    if (refused) return { result: steered({ ...refused, stored: false }, 'picture') };
    const prepared = await withResolvedImages(withSelectionSheet(ops, file, selection), caller, deps.images ?? defaultOfficeImageDeps());
    if ('error' in prepared) return { result: { error: prepared.error, stored: false } };
    const outcome = await applyEdit(file, bytes, prepared.ops, ackOf(args.acknowledge), family === 'pdf' ? withPdfSource(ctx, deps) : deps);
    if (outcome.ok === false) return { result: { error: outcome.errors.map((e) => e.message).join(' '), errors: outcome.errors.map((e) => ({ i: e.i })), stored: false } };
    const scope = checkSelection({ file, ops: prepared.ops, outcome, outsideSelection: args.outsideSelection === true, message: ctx.officeFiles?.message?.() }, selection);
    if (scope.ok === false) return { result: steered({ error: scope.error, stored: false }, 'selection') };
    const said = await inNotation(editAnswer(outcome), file, ctx, deps);
    const answer = outcome.bytes && family === 'docx' ? withNewParagraphIds(said, prepared.ops, sha256(bytes), sha256(outcome.bytes)) : said;
    return { outcome, answer, note: scope.note };
}

/** Excel cell lines with their numbers in the person's notation, so what the model quotes matches the panel. */
async function inNotation<T extends { model: Record<string, unknown> }>(said: T, file: ResolvedOfficeFile, ctx: OfficeToolContext, deps: OfficeToolDeps): Promise<T> {
    const after = said.model.after;
    if (!deps.language || formatFamily(file.format || file.name) !== 'xlsx' || !Array.isArray(after)) return said;
    const lang = await deps.language(ctx).catch(() => 'en');
    return { ...said, model: { ...said.model, after: localCellLines(after as string[], lang) } };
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
    const check = outcome.pdfPages
        ? await pdfPageCheck({ name: file.name, version: file.version, before: bytes, after: outcome.bytes, pages: outcome.pdfPages }, deps.pdfPageText)
        : null;
    return storeEdit({ file, target, outcome: { ...outcome, bytes: outcome.bytes }, answer, note, check }, ctx, deps);
}

/**
 * office_edit read the file itself to change it, and `after` is how the changed part now reads: the answer comes from
 * that. Without it a model that changed a file before looking into it told the person it had "changed it without
 * checking first", which reads as a mistake on their file. A summary that reworded a deadline ("before" for the
 * file's "at the latest") changed what the file says.
 */
const SEEN = 'office_edit read the file for this change, and "after" is how the changed part now reads: answer from it, quoting dates and amounts as the file writes them. No need to look again; never tell the order of your steps.';
const seenOf = (after: unknown): string | undefined => (Array.isArray(after) && after.length ? SEEN : undefined);

type StoreJob = {
    file: ResolvedOfficeFile; target: { name: string; latest: number; line: string }; outcome: EditDone & { bytes: Buffer }; answer: ReturnType<typeof editAnswer>; note: string | undefined;
    /** A PDF whose pages were replaced: those pages checked against the version before (./officePdfPageCheck.mts). */
    check?: Awaited<ReturnType<typeof pdfPageCheck>>;
};

/**
 * Write the changed file: a library file the person may edit gets its next version in Documents itself
 * (core/documents/fileVersionWriter.mts). A library file is called what Documents calls it (a new file takes its name
 * from its first change), so the chat and Documents show one name.
 */
async function writeEdit(job: StoreJob, replaceVersion: number | null, ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps) {
    const { file, target, outcome } = job;
    const library = parseLibraryFileKey(file.storageKey);
    const stored = await writeFileVersion({
        userId: ctx.userId, name: target.name, bytes: outcome.bytes, format: outcome.format, sourceKey: file.storageKey, conversationId: ctx.conversationId ?? null,
        by: 'edit', replaceVersion, maxVersions: deps.limits.maxVersions,
        retryHeadKey: library ? ctx.officeFiles?.retryHeadKey?.(library.documentId, file.storageKey) : undefined,
    }, deps.storage);
    return { stored, name: stored.library && stored.name ? stored.name : target.name };
}

/** The check of replaced PDF pages on the card; what the model reads of it. */
function checkOn(card: Record<string, unknown>, check: StoreJob['check']): unknown {
    if (!check) return undefined;
    card.check = check.card;
    return check.model;
}

/** Store the changed file as this turn's version of its line, and answer with its card. */
async function storeEdit(job: StoreJob, ctx: OfficeToolContext & { userId: string }, deps: OfficeToolDeps): Promise<Result> {
    const { file, target, outcome, answer, note } = job;
    const { line } = target;
    const earlier = turnVersionOf(ctx.officeFiles, line);
    const { stored, name } = await writeEdit(job, earlier?.library ? earlier.version : null, ctx, deps);
    if (!stored.library) deps.warmPreview?.({ bytes: outcome.bytes, format: outcome.format, ownerPrefix: `users/${ctx.userId}/` });
    const turn = keepTurnVersion(ctx.officeFiles, { line, name, version: stored.library?.version ?? target.latest + 1, derivedFrom: { name: file.name, version: file.version }, changed: answer.changed, summary: answer.lastChange, url: stored.url, library: stored.library });
    const card = versionCard({ name, version: turn.version, derivedFrom: turn.derivedFrom, key: stored.key, url: stored.url, format: outcome.format, bytes: outcome.bytes, changed: turn.changed, summary: turnSummary(turn), line, library: stored.library });
    // This turn's earlier card of the line, under another name (saveAs), makes way for this one: one version, one card.
    if (earlier && earlier.name !== name) card.drops = earlier.url;
    const check = checkOn(card, job.check);
    replaceTurnFile(ctx.officeFiles, card, line, filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId), ctx.userId);
    const look = lookHint(file, outcome, ctx.officeFiles?.pagesViewable?.());
    const problems = problemsLine(answer.model.warnings, turn.version);
    const same = turn.edits > 1 ? `Version ${turn.version} holds all ${turn.edits} edits of this turn: describe them together, once.` : undefined;
    const head = present({ note, copied: stored.copied ? COPIED_NOTE : undefined, drive: stored.drive && stored.drive !== 'saved' ? DRIVE_NOTES[stored.drive] : undefined });
    const seen = seenOf(answer.model.after);
    const pages = await pagesOf({ storageKey: stored.key, userId: ctx.userId, bytes: outcome.bytes, format: outcome.format }, deps);
    return { ...head, file: card, sourceName: file.name, version: turn.version, madeFrom: `${turn.derivedFrom.name} v${turn.derivedFrom.version}`, ...present({ sameVersion: same }), ...answer.model, ...present({ check, seen, pages, problems, look }) };
}

/** The page facts of a changed Word document; nothing when they cannot be read now (never fails the edit). */
async function pagesOf(input: PageFactsInput, deps: OfficeToolDeps): Promise<string | null> {
    try {
        return await (deps.pageFacts ?? ((i: PageFactsInput) => wordPageFacts(i)))(input);
    } catch (err) {
        (nodeRequire('../utils/bestEffort') as { bestEffort: (label: string, e: unknown) => void }).bestEffort('integrations/officeFileTools:pagesOf', err);
        return null;
    }
}

/** The fields that have a value, in the order given. */
function present(fields: Record<string, unknown>): Result {
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

/** office_edit. Never throws. Edits of one file in one turn run one after the other. */
export async function executeOfficeEdit(raw: unknown, ctx: OfficeToolContext, deps: OfficeToolDeps = defaultOfficeToolDeps()): Promise<Result> {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to change a file.' };
    if (ctx.incognito) return { error: 'An incognito chat keeps nothing, so a changed copy of the file cannot be stored here. The person can make this change in a normal chat.' };
    const args = argsOf(raw);
    const first = fileFor(args.file, ctx, userId);
    if ('error' in first) return first;
    const run = async (): Promise<Result> => {
        // Resolved again in the queue: an edit before this one may have stored a newer version.
        const again = fileFor(args.file, ctx, userId);
        if ('error' in again) return again;
        try {
            return await editOne(again.file, args, { ...ctx, userId }, deps);
        } catch (err) {
            return failure(err);
        }
    };
    return ctx.officeFiles ? ctx.officeFiles.serialise(lineOf(first.file), run) : run();
}

/** The dispatcher's entry (integrations/toolFamilies.js); show_file opens a file beside the chat (./showFileTool.mts), undo_file_change takes this turn's version back (./undoFileChangeTool.mts). */
export function executeOfficeFileTool(toolName: string, args: unknown, ctx: OfficeToolContext): Promise<Result> {
    if (toolName === SHOW_FILE_TOOL_NAME) return Promise.resolve(executeShowFile(args, ctx, defaultOfficeToolDeps().storage));
    if (toolName === UNDO_FILE_CHANGE_TOOL_NAME) return executeUndoFileChangeAsync(args, ctx, defaultOfficeToolDeps().storage);
    return toolName === OFFICE_EDIT_TOOL_NAME ? executeOfficeEdit(args, ctx) : executeOfficeInspect(args, ctx);
}
