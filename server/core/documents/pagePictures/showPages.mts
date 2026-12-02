/**
 * Pictures of pages of a PDF, covered where the Privacy Shield says so: read the pages
 * (pages.analyse), plan the covers on this thread (./mask.mts), draw them (pages.render). Both
 * jobs run in a document parse worker (./job.mts). Pure apart from the dependencies it is given.
 *
 *   showPages(pdf, { pages, region?, sheet? }, state, deps)
 *     → { totalPages, pictures: [{ pages, png, widthPx, heightPx }], shown: [{ page, covered }],
 *         notShown: [{ page, reason }] }
 *
 * A portrait page with much text gets VIEW_PAGES_TEXT_LONG_EDGE so small print stays readable;
 * every other page, VIEW_PAGES_LONG_EDGE. A close-up (region) is drawn at the text edge.
 */
import type { PagePictureLimits } from './limits.mts';
import { planPages, unmaskedPlans, type MaskDeps, type NotShownReason, type PagePlan } from './mask.mts';
import type { AnalysedPage } from './pdfPages.mts';
import type { RenderedPicture, RenderRequest } from './render.mts';
import type { ShieldState } from './shieldDeps.mts';

export interface Region { page: number; x: number; y: number; w: number; h: number }
export interface ShowRequest { pages: number[]; region?: Region | null; sheet?: boolean }

export interface ShowDeps {
    runJob(handler: string, bytes: Buffer, args: Record<string, unknown>): Promise<unknown>;
    /** The mask plan's dependencies, made once per call (detector, token map, expected tokens). */
    maskDeps(totalPages: number): Promise<MaskDeps>;
    limits: Pick<PagePictureLimits, 'longEdge' | 'textLongEdge' | 'maxPixels' | 'regionMaxScale'>;
}

export type NotShown = { page: number; reason: NotShownReason | 'not_in_file' };

export interface ShowResult {
    totalPages: number;
    pictures: RenderedPicture[];
    shown: Array<{ page: number; covered: number }>;
    notShown: NotShown[];
}

/** Characters of text layer that make a portrait page "full of text". */
const TEXT_PAGE_CHARS = 800;

function longEdgeOf(page: AnalysedPage, limits: ShowDeps['limits']): number {
    return page.height > page.width && page.chars >= TEXT_PAGE_CHARS ? limits.textLongEdge : limits.longEdge;
}

const asBuffer = (b: unknown): Buffer => (Buffer.isBuffer(b) ? b : Buffer.from(b as Uint8Array));

export async function showPages(pdf: Buffer, req: ShowRequest, state: ShieldState, deps: ShowDeps): Promise<ShowResult> {
    const asked = req.region ? [req.region.page] : req.pages;
    const analysed = await deps.runJob('pages.analyse', pdf, { pages: asked }) as { totalPages: number; pages: AnalysedPage[] };
    const found = new Set(analysed.pages.map((p) => p.page));
    const notShown: NotShown[] = asked.filter((n) => !found.has(n)).map((page) => ({ page, reason: 'not_in_file' as const }));
    const plans: PagePlan[] = state.on ? await planPages(analysed.pages, await deps.maskDeps(analysed.totalPages)) : unmaskedPlans(analysed.pages);
    const byPage = new Map(analysed.pages.map((p) => [p.page, p]));
    const ok: Array<Extract<PagePlan, { ok: true }>> = [];
    for (const plan of plans) {
        if (plan.ok === true) ok.push(plan);
        else notShown.push({ page: plan.page, reason: plan.reason });
    }
    if (!ok.length) return { totalPages: analysed.totalPages, pictures: [], shown: [], notShown };
    const request: RenderRequest = {
        pages: ok.map((plan) => ({
            page: plan.page, boxes: plan.boxes,
            longEdge: req.region ? deps.limits.textLongEdge : longEdgeOf(byPage.get(plan.page) as AnalysedPage, deps.limits),
        })),
        region: req.region ?? null,
        sheet: req.sheet === true,
        maxPixels: deps.limits.maxPixels,
        regionMaxScale: deps.limits.regionMaxScale,
    };
    const drawn = await deps.runJob('pages.render', pdf, request as unknown as Record<string, unknown>) as RenderedPicture[];
    const pictures = drawn.map((p) => ({ ...p, png: asBuffer(p.png) }));
    return { totalPages: analysed.totalPages, pictures, shown: ok.map((p) => ({ page: p.page, covered: p.covered })), notShown };
}
