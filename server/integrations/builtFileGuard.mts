/**
 * The file builders and the person's own files (create_word_document, create_spreadsheet, create_presentation,
 * create_document), so the product does not depend on the model choosing the right route:
 *
 *   builderGuard(tool, args, ctx)        a build whose content IS an uploaded Word, Excel or PowerPoint file of that
 *                                        kind (most of that file's facts: amounts, names, dates, codes) is refused:
 *                                        the person's file is changed with office_edit, with saveAs for a separate
 *                                        copy. Their upload always stays as version 1, so "keep my original" asks for
 *                                        no new document; the builders take no flag around this. A NEW workbook made
 *                                        from uploaded workbooks is built: a dashboard or an analysis (charts, or
 *                                        sheets the upload lacks), or one that combines it with another file of the
 *                                        chat. The files' facts are read once per turn (cached).
 *   createDocumentGuard(args, ctx, …)    create_document `basedOn` an uploaded Word/PowerPoint file of the same kind
 *                                        is refused the same way (a PDF can only be rebuilt, so it is exempt); a
 *                                        second document from the same source in one conversation is refused,
 *                                        naming the document it already has, and so is a document from a PDF this
 *                                        chat made from a document (that document is changed and rendered again)
 *   registerBuiltFile(result, tool, ctx) a built file is a file of the conversation like an upload: its card gets
 *                                        `officeOf` (name, version, storage key, format) and the turn knows it at once,
 *                                        so office_inspect, office_edit, view_file_pages, extract_file_images and
 *                                        show_file open it by its card name in this turn and later ones
 *   registerFileOfFamily(result, fmt, ctx) the same for a file another tool made in a known format (a filled Word template)
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { isOwnKey } from '../core/documents/chatFiles.mts';
import { scanFacts } from '../core/documents/factsScan.mts';
import { documentOfPdf } from '../core/documents/pdfChangePath.mts';
import { parseLibraryFileKey } from '../core/documents/libraryFileSource.mts';
import { steered, type SteerKind } from '../core/tools/toolOutcome.mts';
import { latestVersionOf, lineOf, officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import { MIN_FACTS, MIN_SHARE } from './documentSourceGuess.mts';
import { addsToWorkbook, sheetNamesOf } from './newWorkbookBuild.mts';
import { formatFamily, type OfficeFormat } from './officeFileToolDefs.mts';
import { replaceTurnFile } from './officeTurnVersion.mts';

const nodeRequire = createRequire(import.meta.url);

export interface BuilderCtx { userId?: string | null; chatFiles?: ChatFile[] | null; officeFiles?: OfficeTurnFiles | null }

const FAMILY_OF_TOOL: Readonly<Record<string, OfficeFormat>> = Object.freeze({
    create_word_document: 'docx', create_spreadsheet: 'xlsx', create_presentation: 'pptx',
});

export interface GuardDeps {
    /** The full extracted text of a kept upload (its extraction), or null. */
    loadText(extractionKey: string): Promise<string | null>;
}

const defaultDeps = (): GuardDeps => ({
    loadText: (k) => (nodeRequire('../core/documents/extractedTextStore') as { loadExtractedTextCached(k: string): Promise<string | null> }).loadExtractedTextCached(k),
});

/** Whether a file line started with an upload of the person (not a file the chat built). */
function startsWithUpload(files: readonly ResolvedOfficeFile[], line: string): boolean {
    const first = files.find((f) => lineOf(f).toLowerCase() === line.toLowerCase());
    return !!first && first.storageKey.includes('/uploads/');
}

/** The person's uploaded files of one kind (each line's latest version) with the chat file behind each. */
function uploadsOfKind(ctx: BuilderCtx & { userId: string }, family: OfficeFormat): Array<{ file: ResolvedOfficeFile; chat: ChatFile }> {
    const chat = filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId);
    const resolved = officeFilesOf(chat, ctx.userId).filter((f) => f.kind === 'office');
    const latest = new Map<string, ResolvedOfficeFile>();
    for (const f of resolved) latest.set(lineOf(f).toLowerCase(), f);
    const out: Array<{ file: ResolvedOfficeFile; chat: ChatFile }> = [];
    for (const [line, file] of latest) {
        if (formatFamily(file.format || file.name) !== family || !startsWithUpload(resolved, line)) continue;
        const behind = [...chat].reverse().find((c) => c.name.toLowerCase() === file.name.toLowerCase() && (c.text || c.extractionKey));
        if (behind) out.push({ file, chat: behind });
    }
    return out;
}

/** What the guard reads of a file of the chat: its facts, and the sheet names its text gives (a workbook). */
interface FileFacts { keys: Set<string>; sheets: string[] }

/** Facts of the chat's files, per turn (the turn's own objects are the key). */
const factsCache = new WeakMap<object, Map<string, FileFacts>>();

const factKeys = (text: string): Set<string> => new Set(scanFacts(text).map((f) => f.key));

async function factsOf(chat: ChatFile, ctx: BuilderCtx, deps: GuardDeps): Promise<FileFacts> {
    const owner = (ctx.officeFiles ?? ctx.chatFiles ?? null) as object | null;
    const table = owner ? factsCache.get(owner) ?? new Map<string, FileFacts>() : new Map<string, FileFacts>();
    if (owner) factsCache.set(owner, table);
    const id = chat.extractionKey ?? chat.storageKey ?? `name:${chat.name}`;
    const known = table.get(id);
    if (known) return known;
    const full = chat.extractionKey ? await deps.loadText(chat.extractionKey).catch(() => null) : null;
    const text = full || chat.text || '';
    const facts = { keys: factKeys(text), sheets: sheetNamesOf(text) };
    table.set(id, facts);
    return facts;
}

/** Every text in a builder call's arguments, one per line. */
export function contentText(value: unknown, out: string[] = []): string {
    if (typeof value === 'string') out.push(value);
    else if (typeof value === 'number') out.push(String(value));
    else if (Array.isArray(value)) for (const v of value) contentText(v, out);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) if (k !== 'fileName' && k !== 'nextcloudPath' && k !== 'oneDrivePath') contentText(v, out);
    return out.join('\n');
}

const refusal = (name: string): string => `This is the person's own file "${name}": change it with office_edit (formatting included), so they keep their file. Its upload always stays as version 1; for a separate copy add saveAs.`;

/** The same for a workbook, with the one route for a chart in it and the one for a new workbook made from it. */
const workbookRefusal = (name: string): string => `This is the person's own file "${name}": change it with office_edit (formatting included), so they keep their file; a chart in it is office_edit add_chart. `
    + 'Its upload always stays as version 1; for a separate copy add saveAs. A NEW workbook (create_spreadsheet) is only for a dashboard or an analysis of it, or one that combines it with another attached file.';

/** The uploaded file whose facts the content holds, with what was read of it, or null. */
async function matchingUpload(held: Set<string>, ctx: BuilderCtx & { userId: string }, family: OfficeFormat, deps: GuardDeps): Promise<{ file: ResolvedOfficeFile; facts: FileFacts } | null> {
    if (!held.size) return null;
    let best: { file: ResolvedOfficeFile; facts: FileFacts; share: number } | null = null;
    for (const entry of uploadsOfKind(ctx, family)) {
        const facts = await factsOf(entry.chat, ctx, deps);
        if (facts.keys.size < MIN_FACTS) continue;
        const share = [...facts.keys].filter((k) => held.has(k)).length / facts.keys.size;
        if (share >= MIN_SHARE && (!best || share > best.share)) best = { file: entry.file, facts, share };
    }
    return best;
}

/** Other files of the chat read for a combination, newest first, at most. */
const OTHER_FILES_READ = 6;

/**
 * Whether the content also holds another file of the chat: at least MIN_FACTS facts of it that the matched upload
 * does not have (two months of statements share their column names and payees, not their amounts and dates).
 */
async function combinesAnotherFile(found: { file: ResolvedOfficeFile; facts: FileFacts }, held: Set<string>, ctx: BuilderCtx & { userId: string }, deps: GuardDeps): Promise<boolean> {
    const line = lineOf(found.file).toLowerCase();
    const seen = new Set<string>([line]);
    const others: ChatFile[] = [];
    for (const c of [...filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId)].reverse()) {
        const fileLine = lineOf(c).toLowerCase();
        if (c.kind === 'image' || !(c.text || c.extractionKey) || seen.has(fileLine)) continue;
        seen.add(fileLine);
        others.push(c);
        if (others.length >= OTHER_FILES_READ) break;
    }
    for (const other of others) {
        let distinct = 0;
        for (const k of (await factsOf(other, ctx, deps)).keys) {
            if (held.has(k) && !found.facts.keys.has(k) && ++distinct >= MIN_FACTS) return true;
        }
    }
    return false;
}

/**
 * create_word_document / create_spreadsheet / create_presentation: refused when the content is an upload of that kind,
 * whatever the call says. A NEW workbook made from uploaded workbooks is built: a dashboard or an analysis (charts, or
 * sheets the upload lacks: ./newWorkbookBuild.mts), or one that combines the upload with another file of the chat.
 */
export async function builderGuard(toolName: string, args: Record<string, unknown>, ctx: BuilderCtx, deps: GuardDeps = defaultDeps()): Promise<{ error: string } | null> {
    const family = FAMILY_OF_TOOL[toolName];
    if (!family || !ctx.userId) return null;
    const own = { ...ctx, userId: ctx.userId };
    const held = factKeys(contentText(args));
    const found = await matchingUpload(held, own, family, deps).catch(() => null);
    if (!found) return null;
    if (family !== 'xlsx') return { error: refusal(found.file.name) };
    const newWorkbook = addsToWorkbook(args, found.facts.sheets) || await combinesAnotherFile(found, held, own, deps).catch(() => false);
    return newWorkbook ? null : { error: workbookRefusal(found.file.name) };
}

/** The document already made in this conversation from a source, if any. */
export interface CreateDocumentDeps {
    /** The documents create_document made in this conversation. */
    made(): Array<{ id: string; name?: string; tool?: string }>;
    /** A document's `settings.basedOn` name, or null. */
    basedOnName(id: string): Promise<string | null>;
}

const sameLine = (a: string, b: string, files: readonly ResolvedOfficeFile[]): boolean => {
    const lineOfName = (n: string) => {
        const f = [...files].reverse().find((x) => x.name.toLowerCase() === n.toLowerCase());
        return (f ? lineOf(f) : n).toLowerCase();
    };
    return lineOfName(a) === lineOfName(b);
};

/** The id of a document this conversation already made from `source`. */
async function documentFrom(source: string, files: readonly ResolvedOfficeFile[], chat: readonly ChatFile[], deps: CreateDocumentDeps): Promise<string | null> {
    for (let i = chat.length - 1; i >= 0; i -= 1) {
        const f = chat[i] as ChatFile;
        if (f.built?.documentId && f.derivedFrom && sameLine(f.derivedFrom.name, source, files)) return f.built.documentId;
    }
    for (const doc of deps.made().filter((d) => !d.tool || d.tool === 'create_document').slice(-10)) {
        const name = await deps.basedOnName(doc.id).catch(() => null);
        if (name && sameLine(name, source, files)) return doc.id;
    }
    return null;
}

const KIND_OF_DOCTYPE = (docType: unknown): OfficeFormat => (docType === 'presentation' ? 'pptx' : 'docx');

function blankBuilder(source: ResolvedOfficeFile, ctx: BuilderCtx): string | null {
    const key = parseLibraryFileKey(source.storageKey);
    if (!key || !ctx.officeFiles?.isBlankKey?.(key.documentId, source.storageKey)) return null;
    return Object.entries(FAMILY_OF_TOOL).find(([, family]) => family === key.extension)?.[0] ?? null;
}

/** create_document: refused when `basedOn` is the person's own Word or PowerPoint file of that kind, or a source that already has its document. */
export async function createDocumentGuard(args: Record<string, unknown>, ctx: BuilderCtx, deps: CreateDocumentDeps): Promise<{ error: string; steer: SteerKind } | null> {
    const userId = ctx.userId;
    if (!userId || args.newFile === true || args.basedOn === undefined || args.basedOn === null) return null;
    const chat = filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId);
    const files = officeFilesOf(chat, userId);
    const found = resolveOfficeFile(args.basedOn, files);
    if ('error' in found) return null;
    const source = found.file;
    const builder = blankBuilder(source, ctx);
    if (builder) return steered({ error: `"${source.name}" is the blank file of this chat. Fill it with ${builder}: the result is its next version in Documents. Use newFile:true when the person explicitly wants a separate designed document.` }, 'own_file');
    if (source.kind === 'office' && formatFamily(source.format || source.name) === KIND_OF_DOCTYPE(args.docType) && startsWithUpload(files, lineOf(source))) return steered({ error: refusal(source.name) }, 'own_file');
    const madeFrom = source.kind === 'pdf' ? documentOfPdf(chat, source.name) : null;
    if (madeFrom) return steered({ error: `"${source.name}" was made from document ${madeFrom} in this conversation. Change that document (document_read, then document_edit) and deliver it again with document_download "pdf": that is the next version of "${source.name}".` }, 'existing_document');
    const existing = await documentFrom(source.name, files, chat, deps);
    if (!existing) return null;
    return steered({ error: `"${source.name}" already has its document in this conversation (documentId ${existing}). Change that one (document_read, then document_edit or document_write) and deliver it again with document_download: the person gets its next version under the same name. A second document only when they ask for one (newFile:true).` }, 'existing_document');
}

const PROXY_PREFIX = '/api/storage/file/';

/** The storage key behind a storage proxy address (stores/storageStore.js buildProxyUrl), or null. */
export function keyOfProxyUrl(url: unknown): string | null {
    if (typeof url !== 'string' || !url.startsWith(PROXY_PREFIX)) return null;
    try {
        return url.slice(PROXY_PREFIX.length).split('/').map(decodeURIComponent).join('/');
    } catch {
        return null;
    }
}

/** A built file as a file of the conversation: `officeOf` on its card, known to the turn at once. */
export function registerBuiltFile<T>(result: T, toolName: string, ctx: BuilderCtx): T {
    return registerFileOfFamily(result, FAMILY_OF_TOOL[toolName], ctx);
}

/** The same for a file another tool made in a known format (a Word template filled in: docx). */
export function registerFileOfFamily<T>(result: T, family: OfficeFormat | undefined, ctx: BuilderCtx): T {
    const card = (result && typeof result === 'object' ? (result as { file?: unknown }).file : null) as Record<string, unknown> | null;
    const userId = ctx.userId;
    const key = keyOfProxyUrl(card?.url);
    if (!family || !card || !userId || !key || !isOwnKey(key, userId) || typeof card.name !== 'string') return result;
    const name = card.name;
    const known = filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId);
    const madeNow = (ctx.officeFiles?.versions ?? []).find((v) => v.name.toLowerCase() === name.toLowerCase());
    const version = madeNow?.version ?? latestVersionOf(officeFilesOf(known, userId), name) + 1;
    card.officeOf = { name, version, storageKey: key, format: family };
    replaceTurnFile(ctx.officeFiles, card, name, known, userId);
    return result;
}

/** The real dependencies of createDocumentGuard: the conversation's made documents and the document store. */
export function createDocumentDeps(ctx: { documentScope?: unknown }, userId: string): CreateDocumentDeps {
    const scope = ctx.documentScope as { made?: () => Array<{ id: string; name?: string; tool?: string }> } | null | undefined;
    return {
        made: () => (typeof scope?.made === 'function' ? scope.made() : []),
        basedOnName: async (id) => {
            const store = nodeRequire('../stores/documentStore.js') as { getDocument(id: string, userId: string): Promise<{ settings?: { basedOn?: { name?: unknown } } | null } | null> };
            const name = (await store.getDocument(id, userId))?.settings?.basedOn?.name;
            return typeof name === 'string' ? name : null;
        },
    };
}
