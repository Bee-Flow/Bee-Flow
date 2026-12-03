/**
 * A designed document as a render needs it: every `asset:img_…` reference in its body and stylesheet replaced by the
 * picture itself, as a data: URL. The document renders without the network (services/documentCompose.js strips every
 * remote URL, and the PDF is printed with the network blocked), so its pictures travel inside the HTML.
 *
 * Only the document's own pictures resolve (stores/document/documentPictures.mts, read by its id: the caller has
 * already checked that the reader may read the document). A reference to anything else becomes an empty value, so
 * it renders nothing, and is counted in `missingPictures`.
 */

import { createRequire } from 'node:module';
import { findAssetRefs, refsIn, replaceSpans } from './pictureTokens.mts';
import type { KeptPicture } from './preparePictures.mts';

const nodeRequire = createRequire(import.meta.url);

export interface RenderableDoc { id?: unknown; docType?: unknown; bodyHtml?: unknown; css?: unknown }
type Reader = (documentId: string, refIds: readonly string[]) => Promise<Map<string, KeptPicture>>;

interface PicturesStore { readPictures: Reader; holdsPictures(docType: unknown): boolean }
const store = (): PicturesStore => nodeRequire('../../../stores/document/documentPictures.mts') as PicturesStore;
const log = (): { warn(...args: unknown[]): void } => nodeRequire('../../../telemetry/log');

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function inline(slot: string, pictures: Map<string, KeptPicture>): { text: string; missing: number } {
    let missing = 0;
    const spans = findAssetRefs(slot).map((r) => {
        const p = pictures.get(r.id);
        if (!p) missing += 1;
        return { ...r, value: p ? `data:${p.mime};base64,${p.bytes.toString('base64')}` : '' };
    });
    return { text: replaceSpans(slot, spans), missing };
}

/** The document with its pictures inside; the same object when it has no references. */
export async function withDocumentPictures<T extends RenderableDoc>(doc: T, read: Reader | null = null): Promise<T & { missingPictures?: number }> {
    const body = text(doc?.bodyHtml);
    const css = text(doc?.css);
    if (!doc || (!body.includes('asset:img_') && !css.includes('asset:img_'))) return doc;
    if (!store().holdsPictures(doc.docType)) return doc;
    const refs = refsIn(`${body}\n${css}`);
    let pictures = new Map<string, KeptPicture>();
    try {
        pictures = await (read || store().readPictures)(String(doc.id || ''), refs);
    } catch (e) {
        log().warn('[DocumentPictures] pictures not read for a render:', e instanceof Error ? e.message : String(e));
    }
    const b = inline(body, pictures);
    const c = inline(css, pictures);
    const missing = b.missing + c.missing;
    if (missing > 0) log().warn(`[DocumentPictures] ${missing} picture reference(s) of a document render nothing`);
    return { ...doc, bodyHtml: b.text, css: c.text, ...(missing > 0 ? { missingPictures: missing } : {}) };
}

/**
 * A stored row (snake_case, or with a camelCase revision snapshot over it) with its pictures inside, read the way a
 * package captures a template (projects/stages/stagePayload.js compares the two).
 */
export async function withRowPictures<T extends Record<string, unknown>>(row: T): Promise<T> {
    const camel = row.bodyHtml !== undefined;
    const body = camel ? row.bodyHtml : row.body_html;
    if (typeof body !== 'string' || !body.includes('asset:img_')) return row;
    const shown = await withDocumentPictures({ id: row.id, docType: row.docType ?? row.doc_type, bodyHtml: body, css: row.css });
    return { ...row, [camel ? 'bodyHtml' : 'body_html']: shown.bodyHtml, css: shown.css };
}
