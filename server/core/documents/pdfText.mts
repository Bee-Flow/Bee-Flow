/**
 * office_edit replace_text on a PDF (./officeEdit.mts): a short run of text (an amount, a date, a name, a line) is
 * changed where it stands, and nothing else on the page is touched.
 *
 *   replace_text {find, replace, page?, all?, align?: auto|left|right}
 *
 * The text-showing operator that draws `find` is rewritten in the page's content stream: the glyphs before and after
 * the run stay byte for byte, the run itself becomes the new text, and a position adjustment keeps the operator's
 * total advance, so everything after it stays where it was. The old text is gone from the file (not covered up), and
 * the colour, size, spacing, clipping and whatever lies under the run stay as they are.
 *
 * The new text is written in the file's own font when every character of it is a glyph that font is seen drawing on
 * the searched pages (a subset font holds only those), or, for a font that is not in the file, any character of its
 * encoding. Otherwise it is set in the standard font closest to it (Helvetica, Times or Courier, bold and italic as
 * the original), switched on for the run only. `align` "auto" keeps the right edge of a number or amount (a column of
 * amounts stays aligned) and the left edge of other text; when a number grows into something on its left, its left
 * edge is kept instead.
 *
 * Refused, with the reason, so the caller can rebuild the page instead: `find` not on the page(s) or more than once
 * (without all:true), spread over more than one text piece or line, inside a reusable block (form XObject), invisible
 * text over a scanned picture, text with a replacement text for screen readers (ActualText), vertical writing, a font
 * whose widths are unknown, characters no standard font has, or new text that is much wider than the old or would run
 * into other text, lines or pictures. The changed page is read again and compared before the bytes are returned.
 *
 *   ./pdfTextModel.mts   the page as the page model reads it, the plan of a run, the refusal
 *   ./pdfTextFonts.mts   the new text in the file's own font or the closest standard font
 *   ./pdfTextWrite.mts   the operator rewritten, the page written back and read again
 *
 * Cap, from the environment on every call (0 = unlimited):
 *   PDF_TEXT_MAX_PAGES   200   pages searched when no page is named
 */
import { envInt } from '../../utils/envNumber.mts';
import { openForRewrite, type PdfDocument } from './pdfMeta.mts';
import { inOwnFont, inStandardFont, proofOf, type Proof } from './pdfTextFonts.mts';
import { boxOf, fail, isGlyph, lexer, lib, pageModel, type At, type Detail, type Glyph, type Hit, type Item, type PageEdit, type PageModel, type PageObject, type PDFFont, type Plan } from './pdfTextModel.mts';
import { checkPage, writePage, type Rewrite } from './pdfTextWrite.mts';

export { standardFontFor } from './pdfTextFonts.mts';

export const PDF_TEXT_DEFAULTS = Object.freeze({ maxPages: 200 });
const MAX_TEXT = 300;

export interface PdfTextResult { bytes: Buffer; summary: string; after: string[]; warnings: string[] }

interface Args { find: string; replace: string; page: number | null; all: boolean; align: 'auto' | 'left' | 'right' }


/** No-break and figure spaces read as spaces, so `find` written with a plain space still matches. */
const norm = (s: string): string => s.replace(/[\u00a0\u2007\u202f]/g, ' ');

function textsOf(op: Record<string, unknown>, at: At): { find: string; replace: string } {
    const { find, replace } = op;
    if (typeof find !== 'string' || !find.trim()) fail(at, '"find" is the text exactly as the page shows it, e.g. {"op":"replace_text","find":"€ 1.250,00","replace":"€ 1.300,00"}.');
    if (typeof replace !== 'string') fail(at, '"replace" is the new text ("" removes it).');
    if (find.length > MAX_TEXT || replace.length > MAX_TEXT) fail(at, `"find" and "replace" are short runs of at most ${MAX_TEXT} characters; a longer change is a new page (replace_pages).`);
    if (/[\r\n]/.test(find) || /[\r\n]/.test(replace)) fail(at, 'the text spans more than one line; change one line at a time, or make the page again (replace_pages).');
    return { find, replace };
}

function argsOf(op: Record<string, unknown>, pages: number, at: At): Args {
    const { find, replace } = textsOf(op, at);
    const { page, all, align } = op;
    if (page !== undefined && (!Number.isInteger(page) || (page as number) < 1 || (page as number) > pages)) fail(at, `"page" is a page number from 1 to ${pages}.`);
    if (align !== undefined && align !== 'auto' && align !== 'left' && align !== 'right') fail(at, '"align" is auto, left or right: which edge of the text stays where it is.');
    return { find: norm(find), replace, page: page === undefined ? null : (page as number), all: all === true, align: (align as Args['align'] | undefined) ?? 'auto' };
}


function searchedPages(doc: PdfDocument, args: Args, at: At): number[] {
    const count = doc.getPageCount();
    if (args.page) return [args.page];
    const max = envInt('PDF_TEXT_MAX_PAGES', PDF_TEXT_DEFAULTS.maxPages, { min: 0 });
    if (max > 0 && count > max) fail(at, `this PDF has ${count} pages; name the page the text is on ("page").`);
    return Array.from({ length: count }, (_, k) => k + 1);
}

function hitsOn(page: number, model: PageModel, needle: string): Hit[] {
    const hits: Hit[] = [];
    for (const obj of model.objects) {
        if (obj.kind !== 'text' || !obj.text) continue;
        const text = norm(obj.text);
        for (let k = text.indexOf(needle); k >= 0; k = text.indexOf(needle, k + 1)) hits.push({ page, model, obj, at: k });
    }
    return hits;
}

const squeeze = (s: string): string => s.replace(/\s+/g, '');

function notFound(models: Map<number, PageModel>, args: Args, at: At): never {
    const where = args.page ? `page ${args.page}` : 'this PDF';
    for (const model of models.values()) {
        const joined = squeeze(norm(model.objects.map((o) => o.text ?? '').join('')));
        if (joined.includes(squeeze(args.find))) {
            fail(at, `"${args.find}" is on ${where}, but drawn in separate pieces (other words, another line or column), so it cannot be changed in place. Change a shorter part that is one piece (only the number or the date), or make the page again (replace_pages).`);
        }
    }
    fail(at, `"${args.find}" is not on ${where} as written. Copy it exactly as the page shows it (read_file shows the text), or make the page again (replace_pages).`);
}

function tooMany(hits: Hit[], at: At): never {
    const pages = [...new Set(hits.map((h) => h.page))];
    fail(at, `${hits.length} places hold this text (page${pages.length > 1 ? 's' : ''} ${pages.join(', ')}). Use more of the text around it, name the page, or all:true to change every one.`);
}

/** The start offsets of the operators inside a marked-content sequence that carries an ActualText. */
function actualTextOps(model: PageModel, context: import('pdf-lib').PDFContext): Set<number> {
    const { PDFName, PDFDict } = lib();
    const covered = new Set<number>();
    const stack: boolean[] = [];
    const props = model.resources ? context.lookup(model.resources.get(PDFName.of('Properties'))) : undefined;
    for (const o of lexer().parseOperations(model.contentBytes).ops) {
        if (o.op === 'BMC') stack.push(false);
        else if (o.op === 'BDC') {
            const p = o.operands[1] as { dict?: Record<string, unknown>; name?: string } | undefined;
            const named = p?.name && props instanceof PDFDict ? context.lookup(props.get(PDFName.of(p.name))) : undefined;
            stack.push(Boolean(p?.dict && 'ActualText' in p.dict) || (named instanceof PDFDict && named.has(PDFName.of('ActualText'))));
        } else if (o.op === 'EMC') stack.pop();
        else if (stack.includes(true)) covered.add(o.start);
    }
    return covered;
}

/** Why the operator of a hit cannot be rewritten, or null. */
function blocker(hit: Hit, actual: Set<number>): string | null {
    const { obj } = hit;
    const d = obj.detail;
    if (obj.form) return 'is inside a block the page reuses (a form XObject)';
    if (!d || !d.fontKey || !d.fontName || !d.font.info) return 'is drawn in a font this PDF does not name';
    if (d.render === 3 || d.render >= 4) return 'is invisible text over a scanned picture: what the page shows is the picture';
    if (d.font.info.vertical) return 'is written vertically';
    if (!d.font.info.measured) return 'is in a font whose letter widths the PDF does not give';
    if (!d.size || !d.th || Math.abs(d.matrix[0] * d.matrix[3] - d.matrix[1] * d.matrix[2]) < 1e-9) return 'has no size on the page';
    if (actual.has(obj.start)) return 'has a replacement text for screen readers (ActualText) that would still say the old text';
    return null;
}

/** The glyph indexes (into detail.items) from the first to the last glyph of the hit, or null when a glyph is cut. */
function glyphRange(d: Detail, at: number, length: number): [number, number] | null {
    let pos = 0;
    let first = -1;
    for (let k = 0; k < d.items.length; k += 1) {
        const item = d.items[k] as Item;
        if (!isGlyph(item)) continue;
        if (first < 0 && pos === at) first = k;
        if (first < 0 && pos > at) return null;
        pos += item.text.length;
        if (first >= 0 && pos === at + length) return [first, k];
        if (first >= 0 && pos > at + length) return null;
    }
    return null;
}


const NUMERIC_EXTRA = new Set([' ', '.', ',', "'", '\u2019', '+', '-', '\u2212', '\u2013', '(', ')', '%', '/', ':']);

/** Digits with separators, signs and currency: the run of a number, an amount or a date. */
export function looksNumeric(s: string): boolean {
    const t = s.trim();
    return /\d/.test(t) && [...t].every((ch) => (ch >= '0' && ch <= '9') || NUMERIC_EXTRA.has(ch) || /\p{Sc}/u.test(ch));
}



const EPS = 0.05;
const overlaps = (a: number[], b: number[]): boolean => (a[0] as number) < (b[2] as number) - EPS && (b[0] as number) < (a[2] as number) - EPS
    && (a[1] as number) < (b[3] as number) - EPS && (b[1] as number) < (a[3] as number) - EPS;
const contains = (outer: number[], inner: number[]): boolean => (outer[0] as number) <= (inner[0] as number) + EPS && (outer[1] as number) <= (inner[1] as number) + EPS
    && (outer[2] as number) >= (inner[2] as number) - EPS && (outer[3] as number) >= (inner[3] as number) - EPS;

/** What the grown text would run into: another glyph of the same piece, other text, or a line or picture that is not under the run. */
function blockedBy(plan: Omit<Plan, 'edge'>, grown: number[]): string | null {
    const { hit, range } = plan;
    const d = hit.obj.detail as Detail;
    const run = boxOf(d, plan.x0, plan.x1);
    const page = hit.model.box;
    if (!contains(page, grown)) return 'the edge of the page';
    const own = d.items.some((item, k) => isGlyph(item) && (k < range[0] || k > range[1]) && item.text.trim() && overlaps(boxOf(d, item.x, item.x + item.adv), grown));
    if (own) return 'the text next to it';
    for (const o of hit.model.objects) {
        if (o === hit.obj || !overlaps(o.bbox, grown)) continue;
        if (o.kind === 'text' && o.text?.trim()) return `"${o.text.trim().slice(0, 40)}"`;
        if (o.kind !== 'text' && !o.clip && !(contains(o.bbox, run) && contains(o.bbox, grown))) return o.kind === 'image' ? 'a picture' : 'a line or shape';
    }
    return null;
}

function placed(base: Omit<Plan, 'edge'>, args: Args, at: At): Plan {
    const { x0, x1, written } = base;
    const d = base.hit.obj.detail as Detail;
    const oldW = x1 - x0;
    const em = Math.abs(d.size * d.th);
    if (written.width - oldW > Math.max(oldW * 0.5, em)) fail(at, `"${args.replace}" is much wider than "${args.find}" and would not fit where it stands; make the page again (replace_pages).`);
    const numeric = looksNumeric(args.find) && looksNumeric(args.replace);
    const edges: Array<'left' | 'right'> = args.align === 'auto' ? (numeric ? ['right', 'left'] : ['left']) : [args.align];
    let reason = '';
    for (const edge of edges) {
        if (written.width <= oldW + EPS) return { ...base, edge };
        const grown = edge === 'left' ? boxOf(d, x1, x0 + written.width) : boxOf(d, x1 - written.width, x0);
        const by = blockedBy(base, grown);
        if (!by) return { ...base, edge };
        reason = by;
    }
    return fail(at, `"${args.replace}" is wider than "${args.find}" and would run into ${reason}. Use a shorter text, another "align", or make the page again (replace_pages).`);
}

async function planHit(doc: PdfDocument, hit: Hit, args: Args, ctx: { proof: Map<string, Map<string, Proof>>; actual: (m: PageModel) => Set<number>; std: Map<string, PDFFont> }, at: At): Promise<Plan> {
    const why = blocker(hit, ctx.actual(hit.model));
    if (why) fail(at, `"${args.find}" on page ${hit.page} ${why}, so it cannot be changed in place; make the page again (replace_pages).`);
    const d = hit.obj.detail as Detail;
    const range = glyphRange(d, hit.at, args.find.length);
    if (!range) fail(at, `"${args.find}" on page ${hit.page} starts or ends inside a joined letter pair; use a little more or less of the text.`);
    const first = d.items[range[0]] as Glyph;
    const last = d.items[range[1]] as Glyph;
    const written = inOwnFont(d, args.replace, ctx.proof.get(d.fontKey as string)) ?? await inStandardFont(doc, d, args.replace, ctx.std, at);
    return placed({ hit, range, x0: first.x, x1: last.x + last.adv, text: args.replace, written }, args, at);
}

function quoteOf(rw: Rewrite): string {
    const t = rw.text.trim();
    return t.length > 120 ? `${t.slice(0, 117)}...` : t;
}

/** Change a run of text on a PDF's page(s) in place; refuses with a PdfPageError that names operation `i`. */
export async function replacePdfText(bytes: Buffer, op: Record<string, unknown>, i: number): Promise<PdfTextResult> {
    const at = { i };
    const doc = await openForRewrite(bytes);
    const args = argsOf(op, doc.getPageCount(), at);
    const models = new Map<number, PageModel>();
    const cache = new Map<string, unknown>();
    for (const n of searchedPages(doc, args, at)) models.set(n, pageModel().analyzePage(doc.context, doc.getPage(n - 1).node, cache, { detail: true }));
    const hits = [...models.entries()].flatMap(([n, m]) => hitsOn(n, m, args.find));
    if (!hits.length) notFound(models, args, at);
    if (hits.length > 1 && !args.all) tooMany(hits, at);
    const overlapping = hits.some((h, k) => hits.slice(k + 1).some((o) => o.obj === h.obj && o.at < h.at + args.find.length));
    if (overlapping) fail(at, `"${args.find}" overlaps itself in the text; use more of the text around it.`);
    const proof = proofOf(models.values());
    const actualCache = new Map<PageModel, Set<number>>();
    const actual = (m: PageModel): Set<number> => actualCache.get(m) ?? actualCache.set(m, actualTextOps(m, doc.context)).get(m) as Set<number>;
    const plans: Plan[] = [];
    const std = new Map<string, PDFFont>();
    for (const hit of hits) {
        plans.push(await planHit(doc, hit, args, { proof, actual, std }, at));
    }
    const edits = [...new Set(plans.map((p) => p.hit.page))].map((page) => ({ page, model: models.get(page) as PageModel, plans: plans.filter((p) => p.hit.page === page) }));
    const written = edits.map((edit) => ({ edit, rewrites: writePage(doc, edit, at) }));
    await doc.flush();
    for (const { edit, rewrites } of written) checkPage(doc, edit, rewrites, at);
    return finish(doc, args, plans, written);
}

async function finish(doc: PdfDocument, args: Args, plans: Plan[], written: Array<{ edit: PageEdit; rewrites: Map<PageObject, Rewrite> }>): Promise<PdfTextResult> {
    const out = Buffer.from(await doc.save({ useObjectStreams: false }));
    const pages = [...new Set(plans.map((p) => p.hit.page))];
    const where = pages.length === 1 ? `page ${pages[0]}` : `pages ${pages.join(', ')}`;
    const times = plans.length > 1 ? ` (${plans.length} places)` : '';
    const edges = [...new Set(plans.map((p) => p.edge))];
    const kept = plans.some((p) => p.written.width !== p.x1 - p.x0) ? `, ${edges.join(' and ')} edge kept` : '';
    const families = [...new Set(plans.map((p) => p.written.family).filter((f): f is string => Boolean(f)))];
    const warnings = families.length
        ? [`The new text is set in ${families.join(' and ')}, the standard font closest to the file's own: that font does not hold every character of "${args.replace}". It may look slightly different from the text around it.`]
        : [];
    const after = written.flatMap(({ edit, rewrites }) => [...rewrites.values()].map((rw) => `Page ${edit.page}: "${quoteOf(rw)}"`));
    return { bytes: out, summary: `Replaced "${args.find}" with "${args.replace}" on ${where}${times}, in place${kept}.`, after, warnings };
}
