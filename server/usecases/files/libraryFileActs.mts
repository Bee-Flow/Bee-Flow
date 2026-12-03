/**
 * Adding a file to the Documents library and turning one into a page (routes/studioDocuments/libraryFiles.mts).
 *
 *   addUploadedFile   an upload keeps the file as it is: a library file whose version 1 is exactly the bytes that came
 *                     in (an import does the same; nothing is converted on the way in)
 *   addUploadedVersion an upload put in as the next version of a library file (by 'upload'): owner or editor, the
 *                     same kind of file
 *   convertToPage     "Turn into a text you can type in": the explicit conversion, a new page made from the file's
 *                     newest (or a named) version with today's Word/PDF reader (usecases/documentImport.mts); the file
 *                     stays, and the page carries `settings.convertedFrom` and is marked as made from it (`copy_of`).
 */
import { createRequire } from 'node:module';
import { importAsPage, UnreadableFileError } from '../documentImport.mts';
import { familyOfFormat, libraryFormatOf, type FileFamily } from '../../stores/document/libraryFileFormats.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');

type Row = Record<string, unknown>;
type FileView = { document: Row & { id: string; file?: { format?: string; family?: string | null } }; versions: Array<Row & { version: number }>; canEdit: boolean };
export interface UploadedFile { buffer: Buffer; mimetype: string; originalname: string }

export interface LibraryActDeps {
    files: {
        addFile(input: Record<string, unknown>): Promise<Row & { id: string }>;
        getFile(id: string, actor: string): Promise<FileView | null>;
        addVersion(id: string, actor: string, input: { bytes: Buffer; format: string; meta: { by: 'upload' }; maxVersions: number }): Promise<{ status: string; version?: number }>;
        readVersion(id: string, actor: string, version?: number | null): Promise<{ bytes: Buffer; format: string; contentType: string; version: number; title: string } | null>;
        markCopy(documentId: string, ownerId: string, copyOf: string): Promise<void>;
    };
    scan(bytes: Buffer): Promise<{ clean: boolean }>;
    importPage: typeof importAsPage;
}

const realDeps = (): LibraryActDeps => ({
    files: (nodeRequire('../../stores/documentStore.js') as { libraryFiles: LibraryActDeps['files'] }).libraryFiles,
    scan: (bytes) => (nodeRequire('../../middleware/uploadGuard.js') as { scanBuffer: LibraryActDeps['scan'] }).scanBuffer(bytes),
    importPage: importAsPage,
});

/** The name the person gave (a multipart header's file name is not read as UTF-8), else the upload's. */
const titleOf = (name: string | undefined, file: UploadedFile): string => (name && name.trim() ? name.trim() : file.originalname);

/** Keep an upload as a library file of its own, version 1 byte for byte. */
export async function addUploadedFile(
    input: { userId: string; file: UploadedFile; name?: string; folderId?: string | null; kind?: 'upload' | 'import' },
    deps: LibraryActDeps = realDeps(),
): Promise<Row & { id: string }> {
    const { file } = input;
    // The type the upload guard verified by content first, the name only when that says nothing.
    const format = libraryFormatOf('', file.mimetype) ?? libraryFormatOf(file.originalname);
    if (!format) throw new HttpError(415, 'file_type_unsupported', 'Documents keeps Word, Excel, PowerPoint and PDF files and pictures.');
    if (!(await deps.scan(file.buffer)).clean) throw new HttpError(422, 'file_unsafe', 'This file did not pass the virus check.');
    const by = input.kind ?? 'upload';
    return deps.files.addFile({
        userId: input.userId, title: titleOf(input.name, file), versions: [{ bytes: file.buffer, format, meta: { by } }],
        origin: { kind: by }, folderId: input.folderId || null,
    });
}

/** How a refusal names the kind of file this one is. */
const FAMILY_WORDS: Readonly<Record<FileFamily, string>> = Object.freeze({
    word: 'a Word file', excel: 'an Excel file', powerpoint: 'a PowerPoint file', pdf: 'a PDF', picture: 'a picture',
});

const notFound = (): Error => new HttpError(404, 'document_not_found', 'Document not found');
const readOnly = (): Error => new HttpError(403, 'file_read_only', 'You can read this file, but not change it.');

/** The format of an upload meant as a new version of `view`'s file: one the library keeps, of the file's own kind. */
function versionFormatOf(view: FileView, file: UploadedFile): string {
    const format = libraryFormatOf('', file.mimetype) ?? libraryFormatOf(file.originalname);
    if (!format) throw new HttpError(415, 'file_type_unsupported', 'Documents keeps Word, Excel, PowerPoint and PDF files and pictures.');
    const family = view.document.file?.family ?? familyOfFormat(String(view.document.file?.format ?? ''));
    if (family && familyOfFormat(format) !== family) {
        throw new HttpError(415, 'file_kind_differs', `This file is ${FAMILY_WORDS[family]}: a new version of it must be one too.`);
    }
    return format;
}

export interface AddedVersion { document: Row & { id: string }; file: { version: number; added: boolean; versions: Array<Row & { version: number }>; canEdit: boolean } }

/**
 * An upload put in as the next version of a library file ("New version of <name>" when a file of that name is added
 * again): by 'upload', for its owner or an editor; a file of another kind (a PDF for a Word file) is refused.
 * Identical bytes make no version (`added: false`).
 */
export async function addUploadedVersion(
    input: { documentId: string; userId: string; file: UploadedFile; maxVersions: number },
    deps: LibraryActDeps = realDeps(),
): Promise<AddedVersion> {
    const view = await deps.files.getFile(input.documentId, input.userId);
    if (!view) throw notFound();
    if (!view.canEdit) throw readOnly();
    const { file } = input;
    const format = versionFormatOf(view, file);
    if (!(await deps.scan(file.buffer)).clean) throw new HttpError(422, 'file_unsafe', 'This file did not pass the virus check.');
    const out = await deps.files.addVersion(input.documentId, input.userId, { bytes: file.buffer, format, meta: { by: 'upload' }, maxVersions: input.maxVersions });
    if (out.status === 'read_only') throw readOnly();
    if (out.status === 'not_found' || typeof out.version !== 'number') throw notFound();
    const after = await deps.files.getFile(input.documentId, input.userId);
    if (!after) throw notFound();
    return { document: after.document, file: { version: out.version, added: out.status === 'written', versions: after.versions, canEdit: after.canEdit } };
}

const PAGE_FORMATS: Readonly<Record<string, string>> = Object.freeze({
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pdf: 'application/pdf',
});

/** A new page from a Word or PDF library file; the file stays as it is. */
export async function convertToPage(
    input: { documentId: string; userId: string; version?: number | null },
    deps: LibraryActDeps = realDeps(),
): Promise<{ document: Row & { id: string }; picturesLeftOut: boolean }> {
    const source = await deps.files.readVersion(input.documentId, input.userId, input.version ?? null);
    if (!source) throw new HttpError(404, 'document_not_found', 'Document not found');
    const mimetype = PAGE_FORMATS[source.format];
    if (!mimetype) throw new HttpError(415, 'convert_unsupported', 'Only a Word or PDF file can be turned into a text.');
    let made;
    try {
        made = await deps.importPage({
            userId: input.userId, name: source.title, file: { buffer: source.bytes, mimetype, originalname: source.title },
            settings: { convertedFrom: { documentId: input.documentId, version: source.version } },
        });
    } catch (e) {
        if (e instanceof UnreadableFileError) throw new HttpError(422, 'document_import_unreadable', e.message);
        const err = e as { status?: number; errorClass?: string; message?: string };
        if (err.status && err.status < 500) throw new HttpError(err.status, err.errorClass || 'document_import_refused', String(err.message));
        throw e;
    }
    const document = made.document as Row & { id: string };
    await deps.files.markCopy(document.id, input.userId, `file:${input.documentId}`);
    return { document: { ...document, copyOf: `file:${input.documentId}` }, picturesLeftOut: made.picturesLeftOut };
}
