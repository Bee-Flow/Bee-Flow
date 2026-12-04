/**
 * What a PDF needs after pages left it or came in (./pdfPages.mts), so the new version holds no trace of a page
 * that was taken out and says what it could not keep:
 *
 *   lossesOf(doc, page)                     the links and form-field widgets on a page that is taken out
 *   dropFields(doc, widgets)                form fields whose every widget was on a page taken out, out of the form
 *   retargetOutline(doc, moved, gone)       bookmarks to a replaced page open its replacement; those to a deleted
 *                                           page are counted
 *   dropUnreachable(doc, pages)             every object nothing in the file reaches any more (the old page, its
 *                                           text and pictures) left out of the file, not only out of the page list
 *
 * pdf-lib is the only reader here; nothing in the file is run.
 */
import { createRequire } from 'node:module';
import type { PdfDocument } from './pdfMeta.mts';

const nodeRequire = createRequire(import.meta.url);
type PdfLib = typeof import('pdf-lib');
const lib = (): PdfLib => nodeRequire('pdf-lib') as PdfLib;
type PDFPage = import('pdf-lib').PDFPage;
type PDFRef = import('pdf-lib').PDFRef;

/** Objects one walk of the outline follows at most: a looped or huge outline ends the walk. */
const MAX_OUTLINE_ITEMS = 100_000;

export interface PageLosses { links: number; widgets: PDFRef[] }

/** The links and the form-field widgets on a page. */
export function lossesOf(doc: PdfDocument, page: PDFPage): PageLosses {
    const { PDFDict, PDFName, PDFRef } = lib();
    const out: PageLosses = { links: 0, widgets: [] };
    const annots = page.node.Annots();
    if (!annots) return out;
    for (let k = 0; k < annots.size(); k += 1) {
        const ref = annots.get(k);
        const annot = doc.context.lookup(ref);
        if (!(annot instanceof PDFDict)) continue;
        const kind = annot.get(PDFName.of('Subtype'));
        if (kind === PDFName.of('Link')) out.links += 1;
        else if (kind === PDFName.of('Widget') && ref instanceof PDFRef) out.widgets.push(ref);
    }
    return out;
}

/** The field a widget belongs to: its /Parent, or itself when it is a field of its own. */
function fieldOf(doc: PdfDocument, widget: PDFRef): PDFRef {
    const { PDFDict, PDFName, PDFRef } = lib();
    const dict = doc.context.lookup(widget);
    const parent = dict instanceof PDFDict ? dict.get(PDFName.of('Parent')) : undefined;
    return parent instanceof PDFRef ? parent : widget;
}

/** Whether every widget of a field is among those taken out. */
function allWidgetsGone(doc: PdfDocument, field: PDFRef, gone: ReadonlySet<PDFRef>): boolean {
    const { PDFDict, PDFArray, PDFName } = lib();
    const dict = doc.context.lookup(field);
    const kids = dict instanceof PDFDict ? dict.lookupMaybe(PDFName.of('Kids'), PDFArray) : undefined;
    if (!kids) return gone.has(field);
    return kids.asArray().every((kid) => gone.has(kid as PDFRef));
}

/** Take the form fields whose widgets were all on pages taken out out of the form; how many. */
export function dropFields(doc: PdfDocument, widgets: readonly PDFRef[]): number {
    const { PDFArray, PDFDict, PDFName } = lib();
    if (!widgets.length) return 0;
    const form = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
    const fields = form?.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (!fields) return 0;
    const gone = new Set(widgets);
    const doomed = new Set([...new Set(widgets.map((w) => fieldOf(doc, w)))].filter((f) => allWidgetsGone(doc, f, gone)));
    let dropped = 0;
    for (let k = fields.size() - 1; k >= 0; k -= 1) {
        if (doomed.has(fields.get(k) as PDFRef)) {
            fields.remove(k);
            dropped += 1;
        }
    }
    return dropped;
}

/** A destination ([page, …]) pointed at a page that moved: point it at the new one. */
function retargetDest(dest: unknown, moved: ReadonlyMap<PDFRef, PDFRef>, gone: ReadonlySet<PDFRef>): 'moved' | 'gone' | null {
    const { PDFArray, PDFRef } = lib();
    if (!(dest instanceof PDFArray) || dest.size() === 0) return null;
    const first = dest.get(0);
    if (!(first instanceof PDFRef)) return null;
    const to = moved.get(first);
    if (to) {
        dest.set(0, to);
        return 'moved';
    }
    return gone.has(first) ? 'gone' : null;
}

/**
 * Bookmarks: one to a replaced page now opens the page that took its place; one to a page that was deleted is
 * counted (it leads nowhere now). Named destinations are not changed.
 */
export function retargetOutline(doc: PdfDocument, moved: ReadonlyMap<PDFRef, PDFRef>, gone: ReadonlySet<PDFRef>): { moved: number; gone: number } {
    const { PDFDict, PDFName, PDFRef } = lib();
    const count = { moved: 0, gone: 0 };
    const root = doc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
    if (!root) return count;
    const stack: unknown[] = [root.get(PDFName.of('First'))];
    const seen = new Set<PDFRef>();
    while (stack.length && seen.size < MAX_OUTLINE_ITEMS) {
        const ref = stack.pop();
        if (!(ref instanceof PDFRef) || seen.has(ref)) continue;
        seen.add(ref);
        const item = doc.context.lookup(ref);
        if (!(item instanceof PDFDict)) continue;
        const action = item.lookupMaybe(PDFName.of('A'), PDFDict);
        for (const dest of [item.lookup(PDFName.of('Dest')), action?.lookup(PDFName.of('D'))]) {
            const done = retargetDest(dest, moved, gone);
            if (done) count[done] += 1;
        }
        stack.push(item.get(PDFName.of('Next')), item.get(PDFName.of('First')));
    }
    return count;
}

/** The values inside one object that can lead to another. */
function childrenOf(value: unknown): unknown[] {
    const { PDFDict, PDFArray, PDFStream } = lib();
    if (value instanceof PDFDict) return value.values();
    if (value instanceof PDFArray) return value.asArray();
    if (value instanceof PDFStream) return [value.dict];
    return [];
}

/**
 * Leave every object out of the file that its catalog and Info no longer reach. A page that is no longer in the page
 * list is not followed, even where a bookmark, a tag or a widget still names it: such a reference then reads as null,
 * as the PDF format says of a reference to an object that is not there.
 */
export function dropUnreachable(doc: PdfDocument, pages: readonly PDFPage[]): number {
    const { PDFDict, PDFName, PDFRef } = lib();
    const live = new Set(pages.map((p) => p.ref));
    const reached = new Set<PDFRef>();
    const stack: unknown[] = [doc.context.trailerInfo.Root, doc.context.trailerInfo.Info];
    while (stack.length) {
        const value = stack.pop();
        if (!(value instanceof PDFRef)) {
            stack.push(...childrenOf(value));
            continue;
        }
        if (reached.has(value)) continue;
        const obj = doc.context.lookup(value);
        if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Page') && !live.has(value)) continue;
        reached.add(value);
        stack.push(obj);
    }
    let dropped = 0;
    for (const [ref] of doc.context.enumerateIndirectObjects()) {
        if (reached.has(ref)) continue;
        doc.context.delete(ref);
        dropped += 1;
    }
    return dropped;
}
