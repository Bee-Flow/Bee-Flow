/**
 * The shapes of document_download with format "pdf" (./documentPdfDelivery.mts and its parts): the document, the
 * turn's context, the storage and the injectable dependencies.
 */
import type { ChatFile } from '../core/documents/chatFiles.mts';
import type { FileVersionInput, WrittenVersion } from '../core/documents/fileVersionWriter.mts';
import type { OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import type { PdfPage } from '../core/documents/pdfPage.mts';
import type { PdfFacts, ProbePage, RawLayout } from '../core/documents/render/layoutLint.mts';

export const PDF_MIME = 'application/pdf';

/** The chat file a document was made from (stored in its settings by create_document). */
export interface BasedOn { name: string; version?: number; storageKey: string; sha256?: string }

export interface PdfDocument {
    id: string;
    userId?: string;
    name?: string;
    docType?: string;
    bodyHtml?: string;
    settings?: Record<string, unknown> | null;
    /** The document's current revision (what a restore puts back). */
    versionId?: string;
    [key: string]: unknown;
}

export interface PdfDeliveryCtx {
    userId: string;
    /** The conversation: a version written into a Documents file says which chat made it. */
    conversationId?: string | null;
    orgId?: string | null;
    chatFiles?: ChatFile[] | null;
    officeFiles?: OfficeTurnFiles | null;
    /** PDFs made per document in this turn. */
    renders?: Map<string, number> | null;
    /** An incognito chat, and the stream its file goes to (core/conversation/incognitoFile.mts). */
    incognito?: boolean;
    send?: (event: string, data: Record<string, unknown>) => void;
}

export interface PdfDeliveryStorage {
    isAvailable(): boolean;
    buildKey(userId: string, folder: string, name: string): string;
    uploadSealedFile(key: string, bytes: Buffer, contentType: string, scope: { type: 'ud'; id: string }): Promise<unknown>;
    buildProxyUrl(key: string): string;
}

export interface PdfDeliveryDeps {
    render(doc: PdfDocument, orgId: string | null, inspectPage: (page: ProbePage) => Promise<unknown>): Promise<{ buffer: Buffer; inspected?: unknown }>;
    pdfFacts(pdf: Buffer): Promise<PdfFacts | null>;
    /** The PDF's own pages: their lines with sizes (headings, the text the facts are checked on). */
    pages(pdf: Buffer): Promise<PdfPage[]>;
    /** The lines per page of a source PDF (its repeated header), or null for another kind of file. */
    sourcePages(basedOn: BasedOn, userId: string): Promise<string[][] | null>;
    /** The person's language ("nl", "en"): their account's, else the language of the document's text. */
    language(userId: string, text: string): Promise<string>;
    /** Per page whether the made PDF shows its own repeating header (true/false), null where it cannot say; null when unknown. */
    headerPresence?(doc: PdfDocument, pageTexts: string[][], layout: RawLayout | null): Array<boolean | null> | null;
    /** The chat file a document's text was made from, when the call did not say (null: none is clear). */
    recognise(docText: string, ctx: PdfDeliveryCtx): Promise<BasedOn | null>;
    /** Store a document's settings (its recognised `basedOn`). */
    saveSettings(doc: PdfDocument, settings: Record<string, unknown>, userId: string): Promise<unknown>;
    /** Put the document back to an earlier revision (the content of the PDF that stays delivered); true when it was. */
    restore?(doc: PdfDocument, versionId: string, userId: string): Promise<boolean>;
    /** The text of the original file, read again from its bytes; null when it cannot be read. */
    sourceText(basedOn: BasedOn, userId: string): Promise<string | null>;
    documentText(doc: PdfDocument): string;
    fingerprint(doc: PdfDocument): Promise<string>;
    fileName(raw: unknown, fallback: string): string;
    storage: PdfDeliveryStorage;
    limits(): { maxRenders: number; maxFactChars: number; maxVersions?: number };
    /** Write a PDF as the next version of a Documents file of the chat (core/documents/fileVersionWriter.mts). */
    writeVersion?(input: FileVersionInput): Promise<WrittenVersion>;
    stamp(): string;
}

/** settings.basedOn of a document, when it is well-formed. */
export function basedOnOf(settings: unknown): BasedOn | null {
    const raw = settings && typeof settings === 'object' ? (settings as { basedOn?: unknown }).basedOn : null;
    if (!raw || typeof raw !== 'object') return null;
    const b = raw as Record<string, unknown>;
    if (typeof b.name !== 'string' || !b.name || typeof b.storageKey !== 'string' || !b.storageKey) return null;
    const out: BasedOn = { name: b.name, storageKey: b.storageKey };
    if (typeof b.version === 'number') out.version = b.version;
    if (typeof b.sha256 === 'string') out.sha256 = b.sha256;
    return out;
}
