/**
 * The file of the chat a designed document was made from, worked out from the content when the call did not say
 * (create_document without `basedOn`): so the check against the original, the original as the PDF's version 1 in the
 * panel and the original's branding do not depend on the model remembering to name it.
 *
 *   recogniseSource(docText, candidates)   the candidate whose facts (amounts, names, dates, codes:
 *                                          core/documents/factsScan.mts) the document holds: at least MIN_SHARE of
 *                                          that file's facts, at least MIN_FACTS of them, and clearly ahead of the
 *                                          next file (LEAD); otherwise null
 *   recogniseBasedOn(docText, ctx, ...)    that, over the conversation's own uploads and kept files (not the PDFs
 *                                          the chat made, not pictures), as the `basedOn` create_document stores
 *
 * ./documentPdfDelivery.mts stores what it finds in the document's settings exactly as an explicit `basedOn`.
 */
import { scanFacts } from '../core/documents/factsScan.mts';
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { latestVersionOf, officeFilesOf, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import type { BasedOn } from './documentPdfDelivery.mts';

/** Share of a file's facts the document must hold. */
export const MIN_SHARE = 0.6;
/** How far the best file must be ahead of the next one. */
export const LEAD = 0.2;
/** A file with fewer facts than this says too little to be recognised. */
export const MIN_FACTS = 3;
/** Files read at most per document. */
const MAX_CANDIDATES = 6;

export interface SourceCandidate<F> { file: F; text: string }

const keysOf = (text: string): Set<string> => new Set(scanFacts(text).map((f) => f.key));

/** The file the document was made from, by its facts, or null when none is clear. */
export function recogniseSource<F>(docText: string, candidates: ReadonlyArray<SourceCandidate<F>>): { file: F; share: number } | null {
    const held = keysOf(docText);
    if (!held.size) return null;
    const scored = candidates.map((c) => {
        const keys = keysOf(c.text);
        const found = [...keys].filter((k) => held.has(k)).length;
        return { file: c.file, share: keys.size >= MIN_FACTS ? found / keys.size : 0 };
    }).sort((a, b) => b.share - a.share);
    const [best, next] = scored;
    if (!best || best.share < MIN_SHARE) return null;
    return next && best.share - next.share < LEAD ? null : best;
}

export interface RecogniseCtx { userId: string; chatFiles?: ChatFile[] | null; officeFiles?: OfficeTurnFiles | null }

export interface RecogniseDeps {
    /** The text of a kept file, read again from its bytes; null when it cannot be read. */
    readText(file: ResolvedOfficeFile, userId: string): Promise<string | null>;
}

/** The files a document can be made from: the person's own kept files, each name's latest version, newest last. */
function candidatesOf(ctx: RecogniseCtx): ResolvedOfficeFile[] {
    const files = filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId).filter((f) => !f.built && f.kind !== 'image');
    const own = officeFilesOf(files, ctx.userId).filter((f) => f.kind !== 'image');
    const latest = own.filter((f) => f.version === latestVersionOf(own, f.name));
    const byName = new Map(latest.map((f) => [f.name.toLowerCase(), f]));
    return [...byName.values()].slice(-MAX_CANDIDATES);
}

/** The `basedOn` the document's text points at, or null. */
export async function recogniseBasedOn(docText: string, ctx: RecogniseCtx, deps: RecogniseDeps): Promise<BasedOn | null> {
    const files = candidatesOf(ctx);
    if (!files.length || !docText.trim()) return null;
    const read = await Promise.all(files.map(async (file) => ({ file, text: await deps.readText(file, ctx.userId).catch(() => null) })));
    const found = recogniseSource(docText, read.filter((r): r is SourceCandidate<ResolvedOfficeFile> => typeof r.text === 'string' && r.text.length > 0));
    if (!found) return null;
    const f = found.file;
    return { name: f.name, version: f.version, storageKey: f.storageKey, ...(f.packageHash ? { sha256: f.packageHash } : {}) };
}
