/**
 * The library's own acts on a document. Mounted by routes/studioDocuments.js.
 *
 *   POST   /import-file           multipart `file` (.docx or .pdf), name?, folderId? → { document, picturesLeftOut: false }:
 *                                 the file is kept as the file it is (a library file, usecases/files/libraryFileActs.mts);
 *                                 turning it into a page is its own act (POST /:id/file/convert)
 *   PATCH  /folders/:folderId     { name } → { folder }
 *   DELETE /:id/permanently       delete an ARCHIVED document for good → { success };
 *                                 a live one is a 409 document_not_archived
 *
 * ACCESS. All three are the person's own: an import is their private file, a
 * folder is its owner's, and deleting for good is the document's owner's; for
 * anybody else the document or folder is a 404.
 *
 * A FACTORY: `makeLibraryItemsRouter(deps)`; `libraryItemsRouter` is over the real modules.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { deleteDocumentForGood } from '../../usecases/documentDelete.mts';
import { DOCX_MIME, PDF_MIME, UnreadableFileError } from '../../usecases/documentImport.mts';
import { addUploadedFile } from '../../usecases/files/libraryFileActs.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf, worded } = nodeRequire('../../core/http/schemaParts.js') as typeof import('../../core/http/schemaParts.js');
const { lazyGate } = nodeRequire('../../auth/gateMeta.js') as { lazyGate: (load: () => RequestHandler, meta: Record<string, unknown>) => RequestHandler };
const { HttpError, notFound, conflict } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');
const { uploadGuard, scanBuffer } = nodeRequire('../../middleware/uploadGuard.js') as {
    uploadGuard: (opts: { maxBytes: number; allow: readonly string[] }) => RequestHandler; scanBuffer: (buffer: Buffer) => Promise<{ clean: boolean }>;
};
const { perUserRateLimit } = nodeRequire('../../utils/perUserRateLimit.js') as { perUserRateLimit: (opts: Record<string, unknown>) => RequestHandler };

/** The same ceiling as a file imported into a notebook. */
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const FOLDER_TEXT = 'name is the folder\'s name, from 1 to 200 characters.';
const FolderBody = bodyOf({ name: worded(FOLDER_TEXT).trim().min(1, FOLDER_TEXT).max(200, FOLDER_TEXT) }, 'Renaming a folder');
const FOLDER_ID_TEXT = 'folderId is the id of one of your document folders.';
const NAME_TEXT = 'name is the name of the file, at most 400 characters.';
// The name is a field of its own: the file name in a multipart header is not read as UTF-8, so "één.docx" came in garbled.
const ImportBody = bodyOf({ name: worded(NAME_TEXT).max(400, NAME_TEXT).optional(), folderId: worded(FOLDER_ID_TEXT).max(200, FOLDER_ID_TEXT).optional() }, 'Importing a file');

interface Deps {
    requireAuth?: RequestHandler;
    limiter?: RequestHandler;
    deleteForGood?: typeof deleteDocumentForGood;
    importFile?: (input: { userId: string; folderId?: string; name?: string; file: { buffer: Buffer; mimetype: string; originalname: string } }) => Promise<unknown>;
    renameFolder?: (userId: string, folderId: string, name: string) => Promise<unknown>;
}

const userIdOf = (req: Request): string => String((req.session as unknown as { user: { id: string } }).user.id);

/** A refusal of the file or the store (nothing to read, too large, not your folder) as the client's error; anything else stays a 500. */
function refusalOf(e: unknown): unknown {
    if (e instanceof UnreadableFileError) return new HttpError(422, 'document_import_unreadable', e.message);
    const err = e as { status?: number; errorClass?: string; message?: string };
    return err.status && err.status < 500 ? new HttpError(err.status, err.errorClass || 'document_import_refused', String(err.message)) : e;
}

export function makeLibraryItemsRouter(deps: Deps = {}): Router {
    const router = express.Router({ mergeParams: true });
    const requireAuth = deps.requireAuth || lazyGate(() => (nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler }).requireAuth, { axis: 'auth' });
    // Reading a file is real work for the server; this is well above a person dropping a handful in.
    const limiter = deps.limiter || perUserRateLimit({ windowMs: 60_000, max: 20, name: 'document-import' });
    const renameFolder = deps.renameFolder || ((...args: [string, string, string]) => nodeRequire('../../stores/documentStore.js').renameFolder(...args));

    router.post('/import-file', requireAuth, limiter, uploadGuard({ maxBytes: MAX_IMPORT_BYTES, allow: [DOCX_MIME, PDF_MIME] }), validate({ body: ImportBody }), async (req: Request, res: Response) => {
        const file = req.file!;
        if (!(await scanBuffer(file.buffer)).clean) throw new HttpError(422, 'document_import_unsafe', 'This file did not pass the virus check.');
        const { folderId, name } = req.body as { folderId?: string; name?: string };
        const keep = deps.importFile || ((input) => addUploadedFile({ ...input, kind: 'import' }));
        let document;
        try { document = await keep({ userId: userIdOf(req), folderId, name, file }); } catch (e) { throw refusalOf(e); }
        res.status(201).json({ document, picturesLeftOut: false });
    });

    router.patch('/folders/:folderId', requireAuth, validate({ body: FolderBody }), async (req: Request<{ folderId: string }>, res: Response) => {
        const folder = await renameFolder(userIdOf(req as Request), req.params.folderId, (req.body as { name: string }).name);
        if (!folder) throw notFound('folder_not_found', 'Folder not found');
        res.json({ folder });
    });

    router.delete('/:id/permanently', requireAuth, async (req: Request<{ id: string }>, res: Response) => {
        const outcome = await (deps.deleteForGood || deleteDocumentForGood)(req.params.id, userIdOf(req as Request));
        if (outcome === 'not_found') throw notFound('document_not_found', 'Document not found');
        if (outcome === 'not_archived') throw conflict('document_not_archived', 'Archive this document first. Only an archived document can be deleted for good.');
        res.json({ success: true });
    });

    return router;
}

export const libraryItemsRouter: Router = makeLibraryItemsRouter();
