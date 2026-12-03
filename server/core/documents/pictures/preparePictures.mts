/**
 * The pictures of a designed document taken out of its markup before it is stored, so the markup carries a short
 * reference (`asset:img_…`) and never the bytes:
 *
 *   - a `data:image/…;base64,…` picture (pasted, or the frame of the editor saving what it shows) is fitted for print
 *     (./fitPicture.mts) and kept as a picture of the document; the same picture twice is kept once (by the duplicate
 *     key, `keyOf`, of what arrived and of what is kept);
 *   - an `asset:img_…` reference that is already a picture of the document stays;
 *   - one of the writer's own images (generate_image, an upload, extract_file_images) is fitted and kept;
 *   - a picture of another document the writer may read (a copied section, a duplicate) is kept as it is there;
 *   - a picture new to the document gets a new random reference, and the body is changed to name it;
 *   - anything else is unresolved: the call is refused when `strict` (the AI's tools), else it stays and renders
 *     nothing.
 *
 * Pure apart from the injected reads; the caller stores `add` with the document (stores/document/documentPictures.mts).
 */

import { createHash, randomBytes } from 'node:crypto';
import { findAssetRefs, findDataImages, placedWidthMm, refsIn, replaceSpans, ASSET_PREFIX, type Span } from './pictureTokens.mts';
import { CONTENT_WIDTH_MM, documentPictureLimits, pixelsFor, sizeText, type PictureLimits } from './limits.mts';
import { fitPicture, type FitResult, type FitTarget } from './fitPicture.mts';
import { TOO_LARGE_LEAD } from './sizeCheck.mts';

/** A picture the document has: its reference and its duplicate key (`PrepareDeps.keyOf` of its bytes). */
export interface PictureMeta { refId: string; contentKey: string }
export interface PictureSource { bytes: Buffer; mime: string }
export interface KeptPicture extends PictureSource { width: number | null; height: number | null }
export interface NewPicture extends KeptPicture { refId: string }

/** What the model is told about one picture that was kept apart from the markup. */
export interface PictureNote { ref: string; type: string; width: number | null; height: number | null; size: string; fitted: string }
export interface PictureFacts { stored: PictureNote[]; unresolved: string[] }

export interface PrepareDeps {
    /** The pictures the document already has. */
    existing(): Promise<PictureMeta[]>;
    /** One of the writer's own images by its id, or null. */
    ownImage(refId: string): Promise<PictureSource | null>;
    /** The picture with this id of another document the writer may read, or null. */
    otherDocument(refId: string): Promise<KeptPicture | null>;
    /**
     * The duplicate key of a picture's bytes, the same function the document's stored keys were made with (a keyed
     * hash under the document's own key when it is encrypted: stores/document/documentPictures.mts). Default sha-256.
     */
    keyOf?: (bytes: Buffer) => string;
    fit?: (bytes: Buffer, mime: string, target: FitTarget) => Promise<FitResult>;
    limits?: () => PictureLimits;
}
export interface PrepareInput { bodyHtml?: unknown; css?: unknown; strict?: boolean }
export interface Prepared { bodyHtml?: string; css?: string; add: NewPicture[]; facts: PictureFacts | null }

export type PictureRefusal = Error & { status: number; errorClass: string };

export function pictureRefusal(message: string, status: number, errorClass: string): PictureRefusal {
    return Object.assign(new Error(message), { status, errorClass });
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const refOf = (id: string): string => ASSET_PREFIX + id;
/** A new reference: random, so it says nothing about the picture, and the same picture in two documents shares none. */
const newRefId = (): string => `img_${randomBytes(12).toString('hex')}`;

/** The print width for a picture placed at these spots of the body (the widest; the text column when one is not sized). */
function printWidthMm(body: string, starts: number[]): number {
    if (starts.length === 0) return CONTENT_WIDTH_MM;
    return Math.max(...starts.map((at) => placedWidthMm(body, at) ?? CONTENT_WIDTH_MM));
}

interface State {
    body: string;
    css: string;
    limits: PictureLimits;
    strict: boolean;
    byRef: Map<string, unknown>;
    /** Duplicate key → reference. */
    byKey: Map<string, string>;
    keyOf: (bytes: Buffer) => string;
    add: NewPicture[];
    stored: PictureNote[];
    unresolved: string[];
    fit: NonNullable<PrepareDeps['fit']>;
    deps: PrepareDeps;
}

function remember(state: State, picture: NewPicture, widthMm: number | null, kept: boolean): void {
    state.add.push(picture);
    state.byRef.set(picture.refId, picture);
    state.byKey.set(state.keyOf(picture.bytes), picture.refId);
    const fitted = kept ? 'kept as it was' : widthMm === null ? 'copied as it is' : `fitted for ${Math.round(widthMm)} mm at ${state.limits.dpi} dpi`;
    state.stored.push({ ref: refOf(picture.refId), type: picture.mime, width: picture.width, height: picture.height, size: sizeText(picture.bytes.length), fitted });
}

/** The picture fitted for `widthMm`, or the refusal text. */
async function fitted(state: State, source: PictureSource, widthMm: number): Promise<KeptPicture & { kept: boolean } | { error: string }> {
    const out = await state.fit(source.bytes, source.mime, { widthPx: pixelsFor(widthMm, state.limits.dpi), maxBytes: state.limits.pictureBytes });
    if ('error' in out) return out;
    return { bytes: out.bytes, mime: out.mime, width: out.width || null, height: out.height || null, kept: out.kept };
}

function unusable(state: State, what: string, reason: string): void {
    if (state.strict) throw pictureRefusal(`Nothing was written. ${what}: ${reason}`, 422, 'document_picture_unusable');
    state.unresolved.push(what);
}

/** Every data: picture of one slot replaced by its reference. */
async function moveOutData(state: State, slot: 'body' | 'css'): Promise<void> {
    const text = state[slot];
    const spans = findDataImages(text);
    if (spans.length === 0) return;
    const groups = new Map<string, { mime: string; bytes: Buffer; spans: Span[] }>();
    for (const s of spans) {
        const bytes = Buffer.from(s.base64, 'base64');
        const key = state.keyOf(bytes);
        const group = groups.get(key) || { mime: s.mime, bytes, spans: [] };
        group.spans.push(s);
        groups.set(key, group);
    }
    const replaced: Array<Span & { value: string }> = [];
    for (const [rawKey, group] of groups) {
        let refId = state.byKey.get(rawKey) || null;
        if (!refId) {
            const widthMm = slot === 'body' ? printWidthMm(text, group.spans.map((s) => s.start)) : CONTENT_WIDTH_MM;
            const out = await fitted(state, group, widthMm);
            if ('error' in out) { unusable(state, `A pasted picture (${sizeText(group.bytes.length)})`, out.error); continue; }
            refId = state.byKey.get(state.keyOf(out.bytes)) || null;
            if (refId) state.byKey.set(rawKey, refId);
            else {
                refId = newRefId();
                remember(state, { ...out, refId }, widthMm, out.kept);
            }
        }
        for (const s of group.spans) replaced.push({ ...s, value: refOf(refId) });
    }
    state[slot] = replaceSpans(text, replaced);
}

/** One reference the document does not have yet: the reference it is kept under in this document (new, or the same picture already kept), or null. */
async function adopt(state: State, id: string): Promise<string | null> {
    const own = await state.deps.ownImage(id);
    if (own) {
        const starts = findAssetRefs(state.body).filter((r) => r.id === id).map((r) => r.start);
        const widthMm = printWidthMm(state.body, starts);
        const out = await fitted(state, own, widthMm);
        if ('error' in out) { unusable(state, refOf(id), out.error); return null; }
        const same = state.byKey.get(state.keyOf(out.bytes));
        if (same) return same;
        const refId = newRefId();
        remember(state, { ...out, refId }, widthMm, out.kept);
        return refId;
    }
    const elsewhere = await state.deps.otherDocument(id);
    if (elsewhere) {
        const same = state.byKey.get(state.keyOf(elsewhere.bytes));
        if (same) return same;
        const refId = newRefId();
        remember(state, { ...elsewhere, refId }, null, false);
        return refId;
    }
    unusable(state, refOf(id), 'This image cannot be used here: it is not one of your own images. Call list_images to see the images you can use.');
    return null;
}

/** Every reference of both slots renamed to the picture it is kept as. */
function renameRefs(state: State, renames: Map<string, string>): void {
    if (renames.size === 0) return;
    for (const slot of ['body', 'css'] as const) {
        const spans = findAssetRefs(state[slot]).filter((r) => renames.has(r.id)).map((r) => ({ ...r, value: refOf(renames.get(r.id) as string) }));
        state[slot] = replaceSpans(state[slot], spans);
    }
}

/** The working state over the pictures the document already has. */
function startState(input: PrepareInput, known: PictureMeta[], deps: PrepareDeps): State {
    const state: State = {
        body: typeof input.bodyHtml === 'string' ? input.bodyHtml : '', css: typeof input.css === 'string' ? input.css : '',
        limits: (deps.limits || documentPictureLimits)(), strict: input.strict === true,
        byRef: new Map(known.map((m) => [m.refId, m])), byKey: new Map(known.map((m) => [m.contentKey, m.refId])),
        keyOf: deps.keyOf || sha256, add: [], stored: [], unresolved: [],
        fit: deps.fit || ((bytes, mime, target) => fitPicture(bytes, mime, target)), deps,
    };
    return state;
}

/** The answer: the slots that were given (changed by `state` when there is one), the pictures to keep, the facts. */
function answer(input: PrepareInput, state: State | null): Prepared {
    const out: Prepared = { add: state ? state.add : [], facts: null };
    if (typeof input.bodyHtml === 'string') out.bodyHtml = state ? state.body : input.bodyHtml;
    if (typeof input.css === 'string') out.css = state ? state.css : input.css;
    if (state && (state.stored.length || state.unresolved.length)) out.facts = { stored: state.stored, unresolved: state.unresolved };
    return out;
}

/** The slots with their pictures taken out, the pictures to keep, and what the model is told about them. */
export async function preparePictures(input: PrepareInput, deps: PrepareDeps): Promise<Prepared> {
    const joined = `${typeof input.bodyHtml === 'string' ? input.bodyHtml : ''}\n${typeof input.css === 'string' ? input.css : ''}`;
    if (findDataImages(joined).length === 0 && findAssetRefs(joined).length === 0) return answer(input, null);
    const state = startState(input, await deps.existing(), deps);
    await moveOutData(state, 'body');
    await moveOutData(state, 'css');
    const renames = new Map<string, string>();
    for (const id of refsIn(`${state.body}\n${state.css}`)) {
        if (state.byRef.has(id)) continue;
        const kept = await adopt(state, id);
        if (kept && kept !== id) renames.set(id, kept);
    }
    renameRefs(state, renames);
    const placed = refsIn(`${state.body}\n${state.css}`).length;
    if (placed > state.limits.pictures) {
        throw pictureRefusal(`${TOO_LARGE_LEAD} It places ${placed} different pictures; one document may place ${state.limits.pictures}.`, 413, 'document_too_large');
    }
    return answer(input, state);
}
