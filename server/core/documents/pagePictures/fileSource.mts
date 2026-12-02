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
 *                                        Office file becomes a PDF here. readOwnFile checks the prefix again.
 *   pictureFilesPresent(files, userId, attachments)
 *                                        whether the conversation holds a PDF, an Office file, or both
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../chatFiles.mts';
import { isOfficeCandidateName, officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../officeFileRef.mts';
import { filesOfTurn, readOwnFile, type OfficeStorage, type OfficeTurnFiles } from '../officeFileVersions.mts';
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
    /** How long to wait for the converter's PDF of an Office file; default 30 s. */
    renderWaitMs?: number;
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

/** The wait for an Office file's PDF when the caller sets none (the deadline of drawing pages, VIEW_PAGES_TIMEOUT_MS). */
const DEFAULT_RENDER_WAIT_MS = 30_000;

export const NO_OFFICE_RENDERER = 'Pages of Word, Excel and PowerPoint files cannot be drawn on this server. Use office_inspect (views "overview" and "layout") for how the file is built.';

/** The file as a PDF, or why there is none. */
export async function pdfBytesOf(file: ResolvedOfficeFile, userId: string, deps: PictureFileDeps, maxBytes: number): Promise<{ bytes: Buffer } | { error: string }> {
    const bytes = await readOwnFile(file.storageKey, userId, deps.storage, maxBytes);
    if (file.kind === 'pdf') return { bytes };
    const format = file.format ?? previewFormatOf(file.name);
    if (!format) return { error: NO_OFFICE_RENDERER };
    const r = await pdfPreviewWithin({ bytes, format, ownerPrefix: `users/${userId}/` }, deps.renderer, { waitMs: deps.renderWaitMs ?? DEFAULT_RENDER_WAIT_MS });
    if (r.status === 'ready') return { bytes: r.pdf };
    if (r.status === 'unavailable') return { error: NO_OFFICE_RENDERER };
    if (r.status === 'failed') return { error: 'The pages of this file could not be drawn (the converter could not read it). Use office_inspect for how it is built.' };
    if (r.status === 'unsupported') return { error: 'This file is too large to draw its pages. Use office_inspect for how it is built.' };
    return { error: 'This file is still being prepared for pictures. Try again in a moment, or continue without pictures.' };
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
