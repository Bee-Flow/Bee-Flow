/**
 * Which file of a chat a page-picture or image call means, and its bytes as a PDF.
 *
 *   turnFiles(ctx)                       the files of this conversation and turn (earlier files,
 *                                        this turn's uploads, versions stored in this turn)
 *   pictureFileFor(ref, ctx)             a PDF or Office file of those, by { name?, version? }; only files
 *                                        whose original sits under the caller's own users/<id>/ prefix
 *                                        (../officeFileRef.mts officeFilesOf)
 *   pdfBytesOf(file, userId, deps, max)  its bytes as a PDF: a PDF itself; an Office file through the
 *                                        preview source (../preview/previewSource.mts), the one way an
 *                                        Office file becomes a PDF here, waiting while the converter draws a
 *                                        file it has not seen yet. readOwnFile checks the prefix again.
 *   pictureFilesPresent(files, userId, attachments)
 *                                        whether the conversation holds a PDF, an Office file, or both
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../chatFiles.mts';
import { isOfficeCandidateName, officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../officeFileRef.mts';
import { filesOfTurn, OfficeFileUnavailable, readOwnFile, type OfficeStorage, type OfficeTurnFiles } from '../officeFileVersions.mts';
import { previewSourceOf } from '../libraryFileSource.mts';
import { defaultOfficeRenderer, pdfPreviewWithin, previewFormatOf, type OfficeRenderer } from '../preview/previewSource.mts';

const nodeRequire = createRequire(import.meta.url);

export interface PictureFileContext {
    userId?: string | null;
    chatFiles?: ChatFile[] | null;
    officeFiles?: OfficeTurnFiles | null;
    conversationId?: string | null;
}

export interface PictureFileDeps {
    storage: OfficeStorage;
    renderer: OfficeRenderer;
}

export function defaultPictureFileDeps(): PictureFileDeps {
    return { storage: nodeRequire('../../../stores/storageStore') as OfficeStorage, renderer: defaultOfficeRenderer() };
}

export function turnFiles(ctx: PictureFileContext): ChatFile[] {
    return ctx.userId ? filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId) : [];
}

/** The PDF or Office file a call names. */
export function pictureFileFor(ref: unknown, ctx: PictureFileContext): { file: ResolvedOfficeFile } | { error: string } {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to open a file.' };
    const files = officeFilesOf(turnFiles(ctx), userId).filter((f) => f.kind === 'pdf' || f.kind === 'office');
    if (!files.length) return { error: 'There is no PDF, Word, Excel or PowerPoint file in this conversation whose original was kept. The person can attach the file to a message.' };
    return resolveOfficeFile(ref, files);
}

export const NO_OFFICE_RENDERER = 'Pages of Word, Excel and PowerPoint files cannot be drawn on this server. Use office_inspect (views "overview" and "layout") for how the file is built.';

/** How a call waits for an Office file the converter has not drawn yet. */
export interface RenderWait {
    /** Most milliseconds to wait in all (0 = ask once). */
    maxMs: number;
    sleep(ms: number): Promise<void>;
    now(): number;
}

export const realWait = (maxMs: number): RenderWait => ({
    maxMs,
    sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); }),
    now: () => Date.now(),
});

export const NOT_DRAWABLE = 'The converter could not draw the pages of this file. Use office_inspect (views "overview" and "layout") for how it is built.';
export const NOT_READY = 'The pages of this file were not drawn in time. Use office_inspect (view "layout") for how it is built, and report from that.';

/**
 * The file as a PDF, or why there is none. An Office file the converter has not drawn yet (a version made a moment
 * ago) is waited for, up to VIEW_PAGES_RENDER_WAIT_MS: the converter answers "rendering" on the first question and
 * the PDF once it is done (the polling is the preview source's pdfPreviewWithin).
 */
export async function pdfBytesOf(file: ResolvedOfficeFile, userId: string, deps: PictureFileDeps, maxBytes: number, wait: RenderWait = realWait(30_000)): Promise<{ bytes: Buffer } | { error: string }> {
    // A sealed library file is drawn under its keyed id and its picture kept encrypted (../libraryFileSource.mts).
    const source = await previewSourceOf(file.storageKey, userId, () => readOwnFile(file.storageKey, userId, deps.storage, maxBytes), (sentence) => new OfficeFileUnavailable(sentence));
    const { bytes } = source;
    if (file.kind === 'pdf') return { bytes };
    const format = file.format ?? previewFormatOf(file.name);
    if (!format) return { error: NO_OFFICE_RENDERER };
    // A wait without a usable length asks once (a NaN would never run out).
    const waitMs = Number.isFinite(wait.maxMs) && wait.maxMs > 0 ? wait.maxMs : 0;
    const r = await pdfPreviewWithin({ ...source, format, ownerPrefix: `users/${userId}/` }, deps.renderer, { waitMs, sleep: wait.sleep, now: wait.now });
    if (r.status === 'ready') return { bytes: r.pdf };
    if (r.status === 'unavailable') return { error: NO_OFFICE_RENDERER };
    if (r.status === 'failed' || r.status === 'unsupported') return { error: NOT_DRAWABLE };
    return { error: NOT_READY };
}

const isPdfName = (name: unknown, type: unknown): boolean => (typeof name === 'string' && name.toLowerCase().endsWith('.pdf')) || type === 'application/pdf';

/** What the conversation holds that pictures can come from. */
export function pictureFilesPresent(files: readonly ChatFile[], userId: string | null | undefined, attachments: unknown): { pdf: boolean; office: boolean } {
    const kept = officeFilesOf(files, userId);
    const attached = (Array.isArray(attachments) ? attachments : []) as Array<{ name?: unknown; type?: unknown } | null>;
    const pdf = kept.some((f) => f.kind === 'pdf') || attached.some((a) => !!a && isPdfName(a.name, a.type));
    const office = kept.some((f) => f.kind === 'office') || attached.some((a) => !!a && !isPdfName(a.name, a.type) && isOfficeCandidateName(a.name, a.type));
    return { pdf, office };
}
