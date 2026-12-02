/**
 * create_document's `basedOn`: the file of the chat a new designed document is made from (a quote restyled as a new
 * PDF). It is resolved like an office_inspect file reference (core/documents/officeFileRef.mts): a file of this
 * conversation whose original bytes were kept under the caller's own prefix, the latest version unless one is
 * named. The document keeps `{ name, version, storageKey, sha256 }` in its settings, so document_download can read
 * the original again and check the facts (integrations/documentPdfDelivery.mts).
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, readOwnFile, sha256, type OfficeStorage, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import type { BasedOn } from './documentPdfDelivery.mts';

const nodeRequire = createRequire(import.meta.url);

export interface BasedOnCtx { chatFiles?: ChatFile[] | null; officeFiles?: OfficeTurnFiles | null }

export interface BasedOnDeps {
    /** sha256 of a kept file that carries none (an upload read before hashes were kept). */
    hashOf(file: ResolvedOfficeFile, userId: string): Promise<string | null>;
}

const defaultDeps = (): BasedOnDeps => ({
    hashOf: async (file, userId) => {
        const storage = nodeRequire('../stores/storageStore.js') as OfficeStorage;
        const { officeEditLimits } = nodeRequire('../core/documents/ooxml/limits.mts') as { officeEditLimits(): { maxFileBytes: number } };
        return sha256(await readOwnFile(file.storageKey, userId, storage, officeEditLimits().maxFileBytes));
    },
});

/** The source of a new document, or null when none was named, or a sentence for the model. */
export async function resolveBasedOn(raw: unknown, ctx: BasedOnCtx, userId: string, deps: BasedOnDeps = defaultDeps()): Promise<{ basedOn: BasedOn } | { error: string } | null> {
    if (raw === undefined || raw === null || raw === '') return null;
    const found = resolveOfficeFile(raw, officeFilesOf(filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId), userId));
    if ('error' in found) return { error: `basedOn: ${found.error}` };
    const file = found.file;
    if (file.kind === 'image') return { error: `basedOn: "${file.name}" is a picture. Name the PDF, Word or PowerPoint file the document is made from.` };
    const hash = file.packageHash || await deps.hashOf(file, userId).catch(() => null);
    return { basedOn: { name: file.name, version: file.version, storageKey: file.storageKey, ...(hash ? { sha256: hash } : {}) } };
}

/** What create_document tells the model about a document made from a file. */
export function basedOnLine(basedOn: BasedOn, houseStyle: boolean): string {
    return `Made from "${basedOn.name}"${houseStyle ? ', in the house style' : ': keep its own branding (its logos via extract_file_images)'}. Copy every amount, name, date and condition verbatim; deliver with document_download({ format: "pdf" }), which checks them against "${basedOn.name}".`;
}

export interface NewDocumentArgs { settings?: Record<string, unknown>; useHouseStyle?: boolean; basedOn?: unknown }

/**
 * The settings of a new document, whether it wears the house style, and what create_document adds to its message;
 * a sentence for the model when `basedOn` names no file of the chat.
 *
 * Only a DECISION against the house style is recorded. An absent key means "nobody decided", which reads as the
 * default ON, so a document made before the house style existed picks the letterhead up the moment one is
 * configured. A document made from a file keeps that file's own branding: the house style only on request.
 */
export async function newDocumentSettings(args: NewDocumentArgs, ctx: BasedOnCtx, userId: string, deps?: BasedOnDeps): Promise<
    { settings: Record<string, unknown>; houseStyle: boolean; lines: string[] } | { error: string }
> {
    const resolved = await resolveBasedOn(args.basedOn, ctx, userId, deps);
    if (resolved && 'error' in resolved) return resolved;
    const basedOn = resolved && 'basedOn' in resolved ? resolved.basedOn : null;
    const houseStyle = basedOn ? args.useHouseStyle === true : args.useHouseStyle !== false;
    const settings = { ...(args.settings || {}), ...(houseStyle ? {} : { houseStyle: false }), ...(basedOn ? { basedOn } : {}) };
    return { settings, houseStyle, lines: basedOn ? [basedOnLine(basedOn, houseStyle)] : [] };
}
