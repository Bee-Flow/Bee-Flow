/**
 * document_download "pdf" of a document whose PDF is a Documents file of the chat (./documentPdfDelivery.mts).
 *
 * A PDF saved from the chat that made it from a designed document, opened again with Edit, carries that document on
 * its card (usecases/files/libraryFileChat.mts). The chat changes the document, and its delivery is the next version
 * of that Documents file, under its name and in Documents itself (core/documents/fileVersionWriter.mts), never a
 * second PDF beside it. A later delivery in the same turn is stored again under the turn's number.
 *
 *   libraryTargetOf(ctx, documentId)    the Documents PDF of the chat made from this document, or null
 *   deliverToLibrary(made, job)         the PDF written as its next version: the card and what the model reads
 */
import { latestFiles, type ChatFile } from '../core/documents/chatFiles.mts';
import { COPIED_NOTE, type WrittenVersion } from '../core/documents/fileVersionWriter.mts';
import { isLibraryFileKey } from '../core/documents/libraryFileSource.mts';
import { filesOfTurn, rememberVersion } from '../core/documents/officeFileVersions.mts';
import { cardOf, modelFactsOf, type Made } from './pdfDeliveryMade.mts';
import { deliveredMessage } from './pdfDeliveryText.mts';
import type { PdfDeliveryCtx, PdfDeliveryDeps, PdfDocument } from './pdfDeliveryTypes.mts';

type Result = Record<string, unknown>;

/** The Documents PDF of the chat this document was made into (its latest version still says so), or null. */
export function libraryTargetOf(ctx: PdfDeliveryCtx, documentId: string): ChatFile | null {
    // An incognito chat stores nothing, not even a version of a Documents file.
    if (ctx.incognito === true) return null;
    const latest = latestFiles(filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId));
    for (let i = latest.length - 1; i >= 0; i -= 1) {
        const f = latest[i] as ChatFile;
        if (f.built?.documentId === documentId && isLibraryFileKey(f.storageKey)) return f;
    }
    return null;
}

export interface LibraryJob {
    doc: PdfDocument;
    ctx: PdfDeliveryCtx;
    deps: PdfDeliveryDeps;
    target: ChatFile;
    left: number;
    language: string;
    builtVersion?: string;
    problems: number;
}

/** This turn's earlier version of the file, taken out of the turn: the new one is stored under its number. */
function takeEarlier(ctx: PdfDeliveryCtx, name: string): ChatFile | null {
    const turn = ctx.officeFiles;
    const earlier = turn?.versions.find((v) => v.name.toLowerCase() === name.toLowerCase() && isLibraryFileKey(v.storageKey)) ?? null;
    if (turn && earlier) turn.versions = turn.versions.filter((v) => v !== earlier);
    return earlier;
}

/** Write the PDF as the next version of `target` (this turn's own version again, when there is one). */
async function writeNext(made: Made, job: LibraryJob, write: NonNullable<PdfDeliveryDeps['writeVersion']>): Promise<WrittenVersion> {
    const { ctx, deps, target } = job;
    const earlier = takeEarlier(ctx, target.name);
    return write({
        userId: ctx.userId, name: target.name, bytes: made.buffer, format: 'pdf', sourceKey: target.storageKey as string, conversationId: ctx.conversationId ?? null,
        by: 'edit', replaceVersion: earlier?.version ?? null, maxVersions: deps.limits().maxVersions ?? 20,
    });
}

/** The card of the written version: the made PDF's, as a version of the Documents file (its document, its line). */
function libraryCard(made: Made, job: LibraryJob, stored: WrittenVersion, at: { name: string; version: number; from: { name: string; version: number } }): Result {
    const { library, url, key: storageKey } = stored;
    const file = cardOf(made, job.doc, { name: at.name, storageKey, url, version: at.version, ...(job.builtVersion ? { builtVersion: job.builtVersion } : {}) });
    const officeOf = file.officeOf as Result;
    officeOf.derivedFrom = at.from;
    if (library) {
        officeOf.library = { documentId: library.documentId };
        file.documentId = library.documentId;
        delete file.builtVersion;
    }
    return file;
}

/** The PDF as the next version of the Documents file it was made into. Throws only what the writer throws. */
export async function deliverToLibrary(made: Made, job: LibraryJob): Promise<Result> {
    const { ctx, deps, target } = job;
    if (!deps.writeVersion) return { error: 'This PDF cannot be stored as a version of its file here.' };
    const from = { name: target.name, version: target.version ?? 1 };
    const stored = await writeNext(made, job, deps.writeVersion);
    const { library, copied } = stored;
    const name = library && stored.name ? stored.name : target.name;
    const version = library?.version ?? from.version + 1;
    const file = libraryCard(made, job, stored, { name, version, from });
    rememberVersion(ctx.officeFiles, file, filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId), ctx.userId);
    return {
        success: true,
        pdf: { name, pages: made.pages, size: made.buffer.length, version },
        nextVersionOf: `${from.name} v${from.version}`,
        ...(copied ? { copied: COPIED_NOTE } : {}),
        ...modelFactsOf(made),
        ...(made.warnings.length ? { layoutWarnings: made.warnings } : {}),
        file,
        message: deliveredMessage({ name, pages: made.pages, problems: job.problems, left: job.left, canLook: ctx.officeFiles?.pagesViewable?.() !== false, language: job.language }),
    };
}
