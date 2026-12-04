/**
 * Where the pages of a PDF page operation come from (core/documents/pdfPages.mts), with the caller's access:
 *
 *   { documentId }                 a designed document (or a page, a presentation) the chat may use
 *                                  (core/documents/aiDocumentScope.js: made in this chat, open beside it, or linked by
 *                                  the person), rendered here at the size of the page it is to fill. The render is
 *                                  passed on by reference: no file is stored and nothing lands in the library, so
 *                                  changing page 11 of a long PDF never makes a separate PDF of page 11. The layout
 *                                  of the laid-out page is measured as document_download measures it
 *                                  (core/documents/render/layoutLint.mts); its warnings go with the result.
 *                                  A PDF file of the library (docType "file") gives its own bytes, `version` or newest.
 *   { name, version? }             a PDF of this conversation, by the name the files list shows
 *
 * Every read goes through the same doors as the rest of the chat's file tools (readOwnFile: the person's own prefix,
 * or a library file through its document's read rule) and stays under OFFICE_EDIT_MAX_FILE_BYTES. Why a source cannot
 * be used is a PdfSourceError, a plain sentence the page operation puts after its own name.
 */
import { createRequire } from 'node:module';
import { resolveOfficeFile, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { OfficeFileUnavailable, readOwnFile, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
import { exceeds } from '../core/documents/ooxml/limits.mts';
import { PdfSourceError, type LoadPdfSource, type PageSize, type PdfSource } from '../core/documents/pdfPages.mts';

const nodeRequire = createRequire(import.meta.url);

export interface SourceDocument { id: string; name?: string; docType?: string; css?: string | null; [key: string]: unknown }

export interface PdfSourceDeps {
    getDocument(id: string, userId: string): Promise<SourceDocument | null>;
    /** The document as a PDF whose pages have `size` (in points), with the layout warnings of the laid-out page. */
    render(doc: SourceDocument, orgId: string | null, size: PageSize): Promise<{ bytes: Buffer; warnings: string[] }>;
    /** The versions of a library file (docType "file"), as the reader may see them; null when there is none. */
    libraryFile(documentId: string, userId: string): Promise<{ versions: Array<{ version: number; format: string; storageKey: string }> } | null>;
}

export interface PdfSourceInput {
    userId: string;
    /** The files of the conversation the tools may open. */
    files: readonly ResolvedOfficeFile[];
    /** The documents the chat may use this turn; none means no document. */
    scope?: { has(id: string): boolean } | null;
    orgId?: string | null;
    storage: OfficeStorage;
    maxFileBytes: number;
}

const NOT_USABLE = 'that document is not one this chat may use (one made in this chat, open beside it, or linked by the person).';

async function readBytes(key: string, input: PdfSourceInput): Promise<Buffer> {
    try {
        return await readOwnFile(key, input.userId, input.storage, input.maxFileBytes);
    } catch (err) {
        if (err instanceof OfficeFileUnavailable) throw new PdfSourceError(err.message);
        throw err;
    }
}

async function fromChatFile(source: { name?: unknown; version?: unknown }, input: PdfSourceInput): Promise<PdfSource> {
    const found = resolveOfficeFile({ name: source.name, version: source.version }, input.files);
    if ('error' in found) throw new PdfSourceError(found.error);
    if (found.file.kind !== 'pdf') throw new PdfSourceError(`"${found.file.name}" is not a PDF. Make the pages as a designed document and name it by documentId.`);
    return { bytes: await readBytes(found.file.storageKey, input), label: `"${found.file.name}" version ${found.file.version}` };
}

async function fromLibraryFile(doc: SourceDocument, version: unknown, input: PdfSourceInput, deps: PdfSourceDeps): Promise<PdfSource> {
    const file = await deps.libraryFile(doc.id, input.userId);
    const versions = file?.versions ?? [];
    const wanted = version === undefined ? null : Number(version);
    const chosen = wanted === null ? versions.reduce<typeof versions[number] | null>((a, v) => (!a || v.version > a.version ? v : a), null) : versions.find((v) => v.version === wanted) ?? null;
    if (!chosen) throw new PdfSourceError(wanted === null ? NOT_USABLE : `"${doc.name ?? 'the file'}" has no version ${wanted}.`);
    if (chosen.format !== 'pdf') throw new PdfSourceError(`"${doc.name ?? 'the file'}" is not a PDF.`);
    return { bytes: await readBytes(chosen.storageKey, input), label: `"${doc.name ?? 'the file'}" version ${chosen.version}` };
}

async function rendered(doc: SourceDocument, size: PageSize, input: PdfSourceInput, deps: PdfSourceDeps): Promise<PdfSource> {
    let made: { bytes: Buffer; warnings: string[] };
    try {
        made = await deps.render(doc, input.orgId ?? null, size);
    } catch (err) {
        throw new PdfSourceError(`document "${doc.name ?? doc.id}" could not be made into pages${err instanceof Error && err.message ? `: ${err.message}` : '.'}`);
    }
    if (exceeds(made.bytes.length, input.maxFileBytes)) throw new PdfSourceError(`document "${doc.name ?? doc.id}" makes a PDF too large to be put into a file here.`);
    return { bytes: made.bytes, label: `document "${doc.name ?? doc.id}"`, warnings: made.warnings };
}

async function fromDocument(source: { documentId: string; version?: unknown }, size: PageSize, input: PdfSourceInput, deps: PdfSourceDeps): Promise<PdfSource> {
    if (!input.scope || typeof input.scope.has !== 'function' || !input.scope.has(source.documentId)) throw new PdfSourceError(NOT_USABLE);
    const doc = await deps.getDocument(source.documentId, input.userId);
    if (!doc) throw new PdfSourceError(NOT_USABLE);
    if (doc.docType === 'spreadsheet') throw new PdfSourceError('a spreadsheet gives no pages here; make the pages as a designed document.');
    if (doc.docType === 'file') return fromLibraryFile(doc, source.version, input, deps);
    return rendered(doc, size, input, deps);
}

/** The reader of `source` for one office_edit call. */
export function pdfSourceLoader(input: PdfSourceInput, deps: PdfSourceDeps = defaultPdfSourceDeps()): LoadPdfSource {
    return async (raw, size) => {
        const source = raw as { documentId?: unknown; name?: unknown; version?: unknown };
        if (typeof source.documentId === 'string' && source.documentId.trim()) return fromDocument({ documentId: source.documentId.trim(), version: source.version }, size, input, deps);
        if (typeof source.name === 'string' && source.name.trim()) return fromChatFile(source, input);
        throw new PdfSourceError('"source" names neither a documentId nor the name of a PDF of this chat.');
    };
}

/**
 * A document's stylesheet with its pages set to `size`: the last @page rule decides the paper. The document's design
 * settings (services/documentCompose.js puts their sheet after the document's own, with a paper size of its own) are
 * folded into the stylesheet first, so the size rule comes after them.
 */
export function withPageSize<T extends SourceDocument>(doc: T, size: PageSize): T {
    if (doc.docType === 'presentation' || doc.docType === 'page') return doc;
    const rule = `@page { size: ${size.width.toFixed(2)}pt ${size.height.toFixed(2)}pt; }`;
    const settings = doc.settings && typeof doc.settings === 'object' ? doc.settings as Record<string, unknown> : null;
    const design = settings?.design && typeof settings.design === 'object'
        ? (nodeRequire('../core/documents/documentDesign.js') as { designCss(d: unknown): string }).designCss(settings.design)
        : '';
    const css = `${typeof doc.css === 'string' ? doc.css : ''}\n${design ? `${design}\n` : ''}${rule}\n`;
    return design ? { ...doc, css, settings: { ...settings, design: undefined } } : { ...doc, css };
}

/** The real stores and renderer, read when a call needs them. */
export function defaultPdfSourceDeps(): PdfSourceDeps {
    return {
        getDocument: async (id, userId) => (nodeRequire('../stores/documentStore.js') as { getDocument(id: string, actor: string): Promise<SourceDocument | null> }).getDocument(id, userId),
        render: async (doc, orgId, size) => {
            const { renderFilledDocument } = nodeRequire('../core/documents/renderFilledDocument.js') as {
                renderFilledDocument(a: Record<string, unknown>): Promise<{ buffer: Buffer; inspected?: unknown }>;
            };
            const lint = nodeRequire('../core/documents/render/layoutLint.mts') as typeof import('../core/documents/render/layoutLint.mts');
            const out = await renderFilledDocument({ document: withPageSize(doc, size), orgId, format: 'pdf', inspectPage: lint.probeLayout });
            return { bytes: out.buffer, warnings: lint.layoutWarnings(lint.rawLayoutOf(out.inspected), null) };
        },
        libraryFile: async (documentId, userId) => {
            const { librarySeams } = nodeRequire('../core/documents/libraryFileSource.mts') as typeof import('../core/documents/libraryFileSource.mts');
            return librarySeams.files().getFile(documentId, userId);
        },
    };
}
