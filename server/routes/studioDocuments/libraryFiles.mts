/**
 * Files in the Documents library (stores/document/libraryFiles.mts). Mounted by routes/studioDocuments.js.
 *
 *   POST   /files                        multipart `file` (+ name?, folderId?) → 201 { document }: kept as the file it is;
 *                                        a file with macros is 415 `file_macro_unsupported`
 *   POST   /files/new                    { kind, name, sheetName, folderId?, projectId? } → 201 { document, conversationId,
 *                                        card }: an empty Word, Excel or PowerPoint file and the regular chat it opens in;
 *                                        out of the list until its first change (usecases/files/libraryBlankFile.mts)
 *   POST   /files/new/abandon            { documentId } → { removed }: its chat was left without a word: the untouched
 *                                        file goes, with that empty chat
 *   POST   /files/from-chat              { conversationId, name, projectId?, folderId? } → 201 { document,
 *                                        alreadyInDocuments: false }: a file of a conversation, with its versions, copied
 *                                        into Documents (or a project); the same file of the same conversation again →
 *                                        200 { document, alreadyInDocuments: true }, the chat's newer versions added; a
 *                                        line that is a Documents file already (Ask Bee) → 200 with that file, so every
 *                                        file action on a chat file can save it first
 *   POST   /:id/file/versions            multipart `file` → 201 { document, file: { version, added, versions, canEdit } }: an
 *                                        upload as the file's next version (by 'upload'), owner or editor only; 200 with
 *                                        `added: false` for the same bytes again; a file of another kind is 415
 *                                        `file_kind_differs`, one with macros 415 `file_macro_unsupported`
 *   GET    /:id/file                     → { document, versions, canEdit }
 *   GET    /:id/file/download?version=N  the bytes of a version (the newest without `version`)
 *   POST   /:id/file/restore             { version } → { document, version }: that version again, as the newest
 *   POST   /:id/file/convert             { version? } → 201 { document, picturesLeftOut }: a page made from the file;
 *                                        the file stays
 *   POST   /:id/file/chat                { conversationId? } → { conversationId, card, message }: "Ask Bee", the file
 *                                        put into a conversation (a new regular chat without one)
 *
 * Renaming, filing in a folder, sharing, moving into a project, archiving and deleting go through the document's own
 * routes (PATCH /:id, the sharing routes, PUT /api/projects/:id/resources, DELETE /:id, DELETE /:id/permanently), as
 * for every document. The list is GET / with `files=1` (routes/studioDocuments.js).
 *
 * ACCESS. Every route reads the document through its own read rule: its owner, the people it is shared with, the
 * members of its project; anybody else gets the document's 404. A version is written by somebody who may edit it
 * (owner, shared for editing, project editor); a reader gets 403 `file_read_only`.
 *
 * A FACTORY: `makeLibraryFilesRouter(deps)`; `libraryFilesRouter` is over the real modules.
 */
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { addUploadedFile, addUploadedVersion, convertToPage, type LibraryActDeps } from '../../usecases/files/libraryFileActs.mts';
import { askAboutLibraryFile, saveChatFileToLibrary, type LibraryChatDeps } from '../../usecases/files/libraryFileChat.mts';
import { libraryFileLimits } from '../../stores/document/libraryFileLimits.mts';
import { LIBRARY_UPLOAD_TYPES, MACRO_REFUSAL, withFormatExtension } from '../../stores/document/libraryFileFormats.mts';
import { LibraryFileUnavailable } from '../../stores/document/libraryFileObjects.mts';
import { makeLibraryChatDeps, makeBlankFileDeps } from './libraryFileDeps.mts';
import { abandonBlankFile, createBlankFile, type BlankFileDeps } from '../../usecases/files/libraryBlankFile.mts';
import { afterLibraryChange } from '../../core/documents/fileVersionWriter.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf, queryOf, worded, wholeNumber, choice } = nodeRequire('../../core/http/schemaParts.js') as typeof import('../../core/http/schemaParts.js');
const { lazyGate } = nodeRequire('../../auth/gateMeta.js') as { lazyGate: (load: () => RequestHandler, meta: Record<string, unknown>) => RequestHandler };
const { HttpError, notFound } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');
type Refusal = { status: number; code: string; error: string };
const { uploadGuard } = nodeRequire('../../middleware/uploadGuard.js') as {
    uploadGuard: (opts: { maxBytes: number; allow: readonly string[]; refuse?: (file: { originalname: string; mimetype: string }) => Refusal | null }) => RequestHandler;
};

const MACRO_ENDINGS = ['.docm', '.xlsm', '.pptm'];
/**
 * A file with macros is not added to Documents (its code would run wherever it is opened); a chat keeps taking one, as
 * it always did. Told apart by its name or its declared type, before the type check, so the person reads why. The
 * store refuses one on every other way in with the same code and sentence (libraryFileLimits checkLibraryVersion).
 */
export function macroRefusal(file: { originalname: string; mimetype: string }): Refusal | null {
    const name = String(file.originalname || '').toLowerCase();
    const type = String(file.mimetype || '').toLowerCase();
    if (!MACRO_ENDINGS.some((e) => name.endsWith(e)) && !type.includes('macroenabled')) return null;
    return { status: MACRO_REFUSAL.status, code: MACRO_REFUSAL.code, error: MACRO_REFUSAL.message };
}
const { perUserRateLimit } = nodeRequire('../../utils/perUserRateLimit.js') as { perUserRateLimit: (opts: Record<string, unknown>) => RequestHandler };
const { contentDisposition } = nodeRequire('../../core/http/contentDisposition.js') as { contentDisposition: (name: string) => string };

type Row = Record<string, unknown>;
type WriteOutcome = { status: string; version?: number };

export interface LibraryFileRouteDeps {
    requireAuth?: RequestHandler;
    files?: () => LibraryActDeps['files'] & LibraryChatDeps['files'] & Pick<BlankFileDeps['files'], 'holdBlank' | 'untouchedBlanks' | 'archiveBlank'> & {
        restoreFileVersion(id: string, actor: string, from: number, maxVersions: number): Promise<WriteOutcome>;
    };
    acts?: Partial<LibraryActDeps>;
    chat?: (req: Request) => LibraryChatDeps;
    maxVersions?: () => number;
    blank?: (req: Request) => BlankFileDeps;
    /** After a new version: a working copy of a file of a connected folder goes back to its drive (core/documents/fileVersionWriter.mts). */
    afterChange?: (documentId: string, userId: string) => Promise<unknown>;
}

const ID_TEXT = (what: string) => `${what} is an id, at most 200 characters.`;
const anId = (what: string) => worded(ID_TEXT(what)).min(1, ID_TEXT(what)).max(200, ID_TEXT(what));
const NAME_TEXT = 'name is the name of the file, at most 400 characters.';
const VERSION_TEXT = 'version is a version number of the file, from 1.';
const UploadBody = bodyOf({ name: worded(NAME_TEXT).max(400, NAME_TEXT).optional(), folderId: anId('folderId').optional() }, 'Adding a file');
const FromChatBody = bodyOf({
    conversationId: anId('conversationId'), name: worded(NAME_TEXT).min(1, NAME_TEXT).max(400, NAME_TEXT),
    projectId: anId('projectId').optional(), folderId: anId('folderId').optional(),
}, 'Saving a file of a conversation');
const NewVersionBody = bodyOf({}, 'A new version of a file');
const VersionQuery = queryOf({ version: wholeNumber(VERSION_TEXT, { min: 1, max: 1_000_000 }).optional() }, 'A file version');
const RestoreBody = bodyOf({ version: wholeNumber(VERSION_TEXT, { min: 1, max: 1_000_000 }) }, 'Restoring a version');
const ConvertBody = bodyOf({ version: wholeNumber(VERSION_TEXT, { min: 1, max: 1_000_000 }).optional() }, 'Turning a file into a text');
const ChatBody = bodyOf({ conversationId: anId('conversationId').optional() }, 'Asking about a file');
const SHEET_TEXT = 'sheetName is the name of the empty sheet, at most 100 characters.';
const NewBody = bodyOf({
    kind: choice(['word', 'excel', 'powerpoint'], 'kind is word, excel or powerpoint.'),
    name: worded(NAME_TEXT).min(1, NAME_TEXT).max(400, NAME_TEXT), sheetName: worded(SHEET_TEXT).min(1, SHEET_TEXT).max(100, SHEET_TEXT),
    folderId: anId('folderId').optional(), projectId: anId('projectId').optional(),
}, 'Starting an empty file');
const AbandonBody = bodyOf({ documentId: anId('documentId') }, 'Leaving an empty file');

const userIdOf = (req: Request): string => String((req.session as unknown as { user: { id: string } }).user.id);
const orgIdOf = (req: Request): string | null => {
    const session = req.session as unknown as { user: { organizationId?: string | null }; connectorOrgId?: string | null };
    return session.connectorOrgId || session.user.organizationId || null;
};
const realFiles = () => (nodeRequire('../../stores/documentStore.js') as { libraryFiles: ReturnType<NonNullable<LibraryFileRouteDeps['files']>> }).libraryFiles;
const realMaxVersions = (): number => (nodeRequire('../../core/documents/ooxml/limits.mts') as typeof import('../../core/documents/ooxml/limits.mts')).officeEditLimits().maxVersions;

/**
 * A refusal of the store (too large, not your folder, archived) as the client's error, and bytes that cannot be kept
 * or read now (storage down: 503, the object gone: 404); anything else stays a 500.
 */
function refusalOf(e: unknown): unknown {
    if (e instanceof LibraryFileUnavailable) return new HttpError(e.status, e.errorClass, e.message);
    const err = e as { status?: number; errorClass?: string; message?: string };
    return err && err.status && err.status < 500 && !(e instanceof HttpError) ? new HttpError(err.status, err.errorClass || 'file_refused', String(err.message)) : e;
}
async function refused<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (e) { throw refusalOf(e); }
}

/** A version's answer as the route's: written, or the reader's 403, or the document's 404. */
function versionAnswer(out: WriteOutcome): number {
    if (out.status === 'read_only') throw new HttpError(403, 'file_read_only', 'You can read this file, but not change it.');
    if (out.status === 'not_found' || typeof out.version !== 'number') throw notFound('document_not_found', 'Document not found');
    return out.version;
}

export function makeLibraryFilesRouter(deps: LibraryFileRouteDeps = {}): Router {
    const router = express.Router({ mergeParams: true });
    const requireAuth = deps.requireAuth || lazyGate(() => (nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler }).requireAuth, { axis: 'auth' });
    const files = deps.files || realFiles;
    const acts = (): LibraryActDeps => ({
        files: files(), scan: (b) => (nodeRequire('../../middleware/uploadGuard.js') as { scanBuffer: LibraryActDeps['scan'] }).scanBuffer(b),
        importPage: (nodeRequire('../../usecases/documentImport.mts') as typeof import('../../usecases/documentImport.mts')).importAsPage, ...deps.acts,
    });
    const chat = deps.chat || ((req: Request) => makeLibraryChatDeps(req, files()));
    const maxVersions = deps.maxVersions || realMaxVersions;
    const afterChange = deps.afterChange || ((documentId: string, userId: string) => afterLibraryChange(documentId, userId, files()));
    // Adding a file is real work (a virus check, an upload); well above a person dropping a handful in.
    const adding = perUserRateLimit({ windowMs: 60_000, max: 30, name: 'library-file-add' });
    const writing = perUserRateLimit({ windowMs: 60_000, max: 60, name: 'library-file-write' });
    const maxBytes = libraryFileLimits().maxBytes || Number.MAX_SAFE_INTEGER;

    router.post('/files', requireAuth, adding, uploadGuard({ maxBytes, allow: LIBRARY_UPLOAD_TYPES, refuse: macroRefusal }), validate({ body: UploadBody }), async (req: Request, res: Response) => {
        const { name, folderId } = req.body as { name?: string; folderId?: string };
        const document = await refused(() => addUploadedFile({ userId: userIdOf(req), file: req.file!, name, folderId }, acts()));
        res.status(201).json({ document });
    });

    const blank = deps.blank || ((req: Request) => makeBlankFileDeps(files(), chat(req)));
    router.post('/files/new', requireAuth, adding, validate({ body: NewBody }), async (req: Request, res: Response) => {
        const body = req.body as { kind: 'word' | 'excel' | 'powerpoint'; name: string; sheetName: string; folderId?: string; projectId?: string };
        const made = await refused(() => createBlankFile({ ...body, userId: userIdOf(req), orgId: orgIdOf(req) }, blank(req)));
        res.status(201).json(made);
    });

    router.post('/files/new/abandon', requireAuth, writing, validate({ body: AbandonBody }), async (req: Request, res: Response) => {
        const removed = await refused(() => abandonBlankFile({ userId: userIdOf(req), documentId: (req.body as { documentId: string }).documentId }, blank(req)));
        res.json({ removed });
    });

    router.post('/files/from-chat', requireAuth, adding, validate({ body: FromChatBody }), async (req: Request, res: Response) => {
        const body = req.body as { conversationId: string; name: string; projectId?: string; folderId?: string };
        const saved = await refused(() => saveChatFileToLibrary({ ...body, userId: userIdOf(req) }, chat(req)));
        res.status(saved.alreadyInDocuments ? 200 : 201).json({ document: saved.document, alreadyInDocuments: saved.alreadyInDocuments });
    });

    // Only somebody who may read the file sends it bytes: the document's read rule answers before the upload is read.
    const readable: RequestHandler = (req, _res, next) => {
        Promise.resolve(files().getFile(String(req.params.id), userIdOf(req)))
            .then((view) => next(view ? undefined : notFound('document_not_found', 'Document not found')), next);
    };
    router.post('/:id/file/versions', requireAuth, adding, readable, uploadGuard({ maxBytes, allow: LIBRARY_UPLOAD_TYPES, refuse: macroRefusal }), validate({ body: NewVersionBody }), async (req: Request<{ id: string }>, res: Response) => {
        const made = await refused(() => addUploadedVersion({ documentId: req.params.id, userId: userIdOf(req as Request), file: req.file!, maxVersions: maxVersions() }, acts()));
        if (made.file.added) await afterChange(req.params.id, userIdOf(req as Request));
        res.status(made.file.added ? 201 : 200).json(made);
    });

    router.get('/:id/file', requireAuth, async (req: Request<{ id: string }>, res: Response) => {
        const view = await files().getFile(req.params.id, userIdOf(req as Request));
        if (!view) throw notFound('document_not_found', 'Document not found');
        res.setHeader('Cache-Control', 'private, no-store');
        res.json(view);
    });

    router.get('/:id/file/download', requireAuth, validate({ query: VersionQuery }), async (req: Request<{ id: string }>, res: Response) => {
        const version = (req.query as { version?: number }).version ?? null;
        const file = await refused(() => files().readVersion(req.params.id, userIdOf(req as Request), version));
        if (!file) throw notFound('file_not_found', 'File not found');
        res.setHeader('Content-Type', file.contentType);
        res.setHeader('Content-Disposition', contentDisposition(withFormatExtension(file.title || 'file', file.format)));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        // nosemgrep: ajinabraham.njsscan.xss.xss_node.express_xss -- a file sent as an attachment with its own Content-Type, not HTML built from the request
        res.send(file.bytes);
    });

    router.post('/:id/file/restore', requireAuth, writing, validate({ body: RestoreBody }), async (req: Request<{ id: string }>, res: Response) => {
        const userId = userIdOf(req as Request);
        const out = await refused(() => files().restoreFileVersion(req.params.id, userId, (req.body as { version: number }).version, maxVersions()));
        const version = versionAnswer(out);
        await afterChange(req.params.id, userId);
        res.json({ document: (await files().getFile(req.params.id, userId))?.document ?? null, version });
    });

    router.post('/:id/file/convert', requireAuth, writing, validate({ body: ConvertBody }), async (req: Request<{ id: string }>, res: Response) => {
        const made = await refused(() => convertToPage({ documentId: req.params.id, userId: userIdOf(req as Request), version: (req.body as { version?: number }).version ?? null }, acts()));
        res.status(201).json(made);
    });

    router.post('/:id/file/chat', requireAuth, writing, validate({ body: ChatBody }), async (req: Request<{ id: string }>, res: Response) => {
        const out = await refused(() => askAboutLibraryFile({ documentId: req.params.id, userId: userIdOf(req as Request), conversationId: (req.body as { conversationId?: string }).conversationId ?? null }, chat(req)));
        res.json(out as Row);
    });

    return router;
}

export const libraryFilesRouter: Router = makeLibraryFilesRouter();
