/**
 * What has to be covered on a page before its picture may go to the AI, or why the page may not
 * go at all. Runs on the server's main thread between reading the pages (./pdfPages.mts) and
 * drawing them (./render.mts); pure apart from the dependencies it is given.
 *
 * The rule: a page picture goes to the model only with every value the Privacy Shield replaced,
 * or would replace, covered. The values to cover on a page are
 *   - what the shield's detection finds in that page's text, under the organisation's policy
 *     (its own data types included), each labelled with the token the conversation gives it;
 *   - every value of the conversation's token map that occurs on the page;
 * and while the shield is on, every raster picture larger than PICTURE_MIN_AREA of the page is
 * covered too (labelled "picture N · likely logo · W×H px"). That share is 0.2%, not more: a
 * signature or a passport photo takes 1 to 2% of an A4 page, and only icons and bullets are smaller.
 *
 * A value is located with a plain string search over the page's text items (./textBoxes.mts) and
 * the whole items it touches are covered.
 *
 * The page is NOT shown, with a reason, when that cannot be guaranteed:
 *   detection_unavailable  the detection call failed, is degraded, or no detector is installed
 *                          (the chat's text path lets text through then; a picture does not go)
 *   blocked_by_policy      the policy blocks personal data and the page holds some
 *   value_unknown          the stored text of the page holds a token whose value is not known
 *   value_not_located      a value known to be on the page (its token is in the page's stored
 *                          text) cannot be found in the page's text layer
 *   image_like             little text layer while the page is mostly drawn (a scan, outlined text)
 *   unreadable_text        the text layer is mostly characters that are not real text
 */
import type { AnalysedPage } from './pdfPages.mts';
import { boxesOf, itemsIn, locate, pageTextOf, type Box, type PageText } from './textBoxes.mts';

export interface MaskBox { box: Box; label: string; kind: 'value' | 'picture' }

export type PagePlan =
    | { page: number; ok: true; boxes: MaskBox[]; covered: number }
    | { page: number; ok: false; reason: NotShownReason };

export type NotShownReason = 'detection_unavailable' | 'blocked_by_policy' | 'value_unknown' | 'value_not_located' | 'image_like' | 'unreadable_text';

export interface Entity { start: number; end: number; text?: string }

/** One detection call's outcome: ok with its entities, or not ok (failed, degraded, absent). */
export type DetectOutcome = { ok: true; entities: Entity[] } | { ok: false };

export interface MaskDeps {
    /** The shield's detection on one page's text; must report a failure, never pass it off as "nothing found". */
    detect(text: string): Promise<DetectOutcome>;
    /** Tokens for these entities, continuing the conversation's numbering: token → value. */
    tokenise(text: string, entities: Entity[]): Record<string, string>;
    /** The conversation's token map, token → value. */
    tokenMap: Readonly<Record<string, string>>;
    /** The tokens the page's stored text holds, when the file's text was kept per page; null when unknown. */
    expectedTokens?(page: number): string[] | null;
    /** The organisation blocks personal data instead of replacing it. */
    blockPolicy?: boolean;
}

/** Raster pictures above this share of the page are covered while the shield is on (about 32×32 pt on A4). */
export const PICTURE_MIN_AREA = 0.002;
/** A page with fewer text-layer characters than this, while mostly drawn, is image-like. */
export const IMAGE_LIKE_MAX_CHARS = 40;
/** Vector paths that make a page with almost no text "drawn" (outlined text is one path per glyph or word). */
const DRAWN_MIN_PATHS = 20;
/** Share of the page raster pictures cover that makes it "drawn". */
const DRAWN_MIN_PICTURE_AREA = 0.5;
/** Share of the text layer that may be characters that cannot be text. */
const MAX_BAD_SHARE = 0.1;
/** Shortest token-map value searched for (shorter ones are not names, numbers or addresses). */
const MIN_VALUE_CHARS = 2;

const pictureArea = (page: AnalysedPage): number => Math.min(1, page.pictures.reduce((sum, p) => sum + (p.stencil ? 0 : p.area), 0));

/** Why a page cannot be checked at all, before any detection; null when it can. */
export function uncheckableReason(page: AnalysedPage): NotShownReason | null {
    if (page.chars > 0 && page.badChars / page.chars > MAX_BAD_SHARE) return 'unreadable_text';
    const drawn = page.pathOps >= DRAWN_MIN_PATHS || pictureArea(page) >= DRAWN_MIN_PICTURE_AREA;
    if (page.chars < IMAGE_LIKE_MAX_CHARS && drawn) return 'image_like';
    return null;
}

/** "picture 2 · likely logo · 120×40 px". */
export function pictureLabel(n: number, p: AnalysedPage['pictures'][number]): string {
    const kind = p.likely === 'unknown' ? '' : ` · likely ${p.likely}`;
    const size = p.widthPx && p.heightPx ? ` · ${p.widthPx}×${p.heightPx} px` : '';
    return `picture ${n}${kind}${size}`;
}

/** The covers of the pictures the page draws (stencils are one colour through a mask: covered as pictures too). */
export function pictureBoxes(page: AnalysedPage): MaskBox[] {
    let n = 0;
    const out: MaskBox[] = [];
    for (const p of page.pictures) {
        if (p.area < PICTURE_MIN_AREA) continue;
        n += 1;
        out.push({ box: p.box, label: pictureLabel(n, p), kind: 'picture' });
    }
    return out;
}

/** The token for a detected value: the one whose value is that text, else one that contains it. */
function tokenFor(text: string, tokens: Readonly<Record<string, string>>): string {
    const wanted = text.trim().toLowerCase();
    const entries = Object.entries(tokens);
    const exact = entries.find(([, v]) => v.trim().toLowerCase() === wanted);
    if (exact) return exact[0];
    const near = entries.find(([, v]) => v.toLowerCase().includes(wanted) || wanted.includes(v.toLowerCase()));
    return near ? near[0] : '[hidden]';
}

class Covers {
    readonly boxes: MaskBox[] = [];
    readonly tokens = new Set<string>();
    readonly page: AnalysedPage;
    constructor(page: AnalysedPage) { this.page = page; }
    readonly #seen = new Set<string>();
    add(items: number[], label: string): void {
        for (const box of boxesOf(this.page.items, items)) {
            const key = `${label}|${box.join(',')}`;
            if (this.#seen.has(key)) continue;
            this.#seen.add(key);
            this.boxes.push({ box, label, kind: 'value' });
        }
        if (items.length) this.tokens.add(label);
    }
}

function coverDetections(text: PageText, entities: Entity[], tokens: Record<string, string>, covers: Covers): void {
    for (const e of entities) {
        const label = tokenFor(e.text ?? text.raw.slice(e.start, e.end), tokens);
        covers.add(itemsIn(text, e.start, e.end), label);
    }
}

/** Cover every occurrence of every known value; the tokens that were found. */
function coverKnownValues(text: PageText, values: Readonly<Record<string, string>>, covers: Covers): Set<string> {
    const found = new Set<string>();
    for (const [token, value] of Object.entries(values)) {
        if (typeof value !== 'string' || value.trim().length < MIN_VALUE_CHARS) continue;
        const hits = locate(text, value);
        if (hits.length) found.add(token);
        for (const items of hits) covers.add(items, token);
    }
    return found;
}

/** The plan for one page while the shield is on. */
export async function planPage(page: AnalysedPage, deps: MaskDeps): Promise<PagePlan> {
    const blocked = uncheckableReason(page);
    if (blocked) return { page: page.page, ok: false, reason: blocked };
    const text = pageTextOf(page.items);
    let entities: Entity[] = [];
    if (text.raw.trim()) {
        let outcome: DetectOutcome;
        try { outcome = await deps.detect(text.raw); } catch { outcome = { ok: false }; }
        if (!outcome.ok) return { page: page.page, ok: false, reason: 'detection_unavailable' };
        entities = outcome.entities.filter((e) => Number.isInteger(e.start) && Number.isInteger(e.end) && e.end > e.start);
    }
    if (entities.length && deps.blockPolicy) return { page: page.page, ok: false, reason: 'blocked_by_policy' };
    const fresh = entities.length ? deps.tokenise(text.raw, entities) : {};
    const values = { ...deps.tokenMap, ...fresh };
    const covers = new Covers(page);
    coverDetections(text, entities, values, covers);
    const found = coverKnownValues(text, values, covers);
    for (const token of deps.expectedTokens?.(page.page) ?? []) {
        if (typeof values[token] !== 'string') return { page: page.page, ok: false, reason: 'value_unknown' };
        if (!found.has(token)) return { page: page.page, ok: false, reason: 'value_not_located' };
    }
    return { page: page.page, ok: true, boxes: [...covers.boxes, ...pictureBoxes(page)], covered: covers.tokens.size };
}

/** The plans for all pages, one after the other (the detector bounds its own concurrency). */
export async function planPages(pages: readonly AnalysedPage[], deps: MaskDeps): Promise<PagePlan[]> {
    const out: PagePlan[] = [];
    for (const page of pages) out.push(await planPage(page, deps));
    return out;
}

/** The plans when the shield is off: every page as it is. */
export function unmaskedPlans(pages: readonly AnalysedPage[]): PagePlan[] {
    return pages.map((p) => ({ page: p.page, ok: true, boxes: [], covered: 0 }));
}

/** What the model reads for a page that is not shown. */
export const NOT_SHOWN_TEXT: Readonly<Record<NotShownReason, string>> = Object.freeze({
    detection_unavailable: 'Personal data on this page could not be checked (the check is unavailable), so the page is not shown.',
    blocked_by_policy: 'This page holds personal data that the organisation\'s privacy policy keeps from the AI, so it is not shown.',
    value_unknown: 'A value that was replaced on this page is no longer known, so it cannot be covered; the page is not shown.',
    value_not_located: 'A value that was replaced on this page could not be found in the page\'s text layer to cover it, so the page is not shown.',
    image_like: 'This page is mostly drawn or scanned with little readable text, so names on it cannot be found and covered; it is not shown.',
    unreadable_text: 'The text layer of this page does not say what the page shows, so names on it cannot be covered; it is not shown.',
});
