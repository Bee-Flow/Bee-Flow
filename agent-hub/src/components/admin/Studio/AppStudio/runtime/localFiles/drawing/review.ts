import type { PDFPageProxy } from 'pdfjs-dist';
import { bitmap, release } from '../pdf';
import { uniqueRegions } from '../regions';
import { LocalFileError, type Plan, type Region, type Sheet, type Word } from '../types';
import { barcodePairs, detect, reportHeading } from './detection';
import { inspectVisual, separateReferenceLabels } from './inspectVisual';
import type { Mask, TextBox } from './model';
import { clearRules, scanTitleBlock } from './scanDetection';
import { specificationIssuers, fittedContact } from './specifications';
import { brandCells } from './symbols';
import { fittedBarcode, reportLogo } from './visualDetection';

export interface DrawingContext {
    signal: AbortSignal;
    plan: Plan;
    recognize: (image: HTMLCanvasElement, details: TextBox[]) => Promise<Word[]>;
}

function fittedLabels(
    canvas: HTMLCanvasElement,
    sheet: Sheet,
    words: TextBox[],
    plan: Plan,
    pairs: ReturnType<typeof barcodePairs>
) {
    const masks: Mask[] = [];
    const { width, height } = sheet;
    const captions = new Map<TextBox, Mask>();
    for (const pair of pairs) {
        const { captionMask, barsMask } = fittedBarcode(canvas, pair, width, height);
        if (captionMask) captions.set(pair.caption, captionMask);
        if (barsMask) masks.push(barsMask);
    }
    const labels = detect(words, width, height, plan, {
        captions,
        onMixed(item, semantic) {
            const mask = fittedContact(canvas, item, width, height, semantic);
            if (mask) masks.push(mask);
            // Even measured splits need confirmation on multi-column rows.
            sheet.mixedContact = true;
        },
    });
    masks.push(...specificationIssuers(canvas, words, width, height));
    // Trim only numeric references with a horizontal baseline and a blank gap.
    const numbers = words.filter((w) => !w.turn && /^\d{4,}$/.test(w.text.trim()));
    separateReferenceLabels(
        canvas,
        labels.filter(
            (m) =>
                m.label === 'Reference' &&
                numbers.some(
                    (w) =>
                        Math.abs((w.x + w.w / 2) / width - m.x - m.w / 2) < 0.00001 &&
                        Math.abs((w.y + w.h / 2) / height - m.y - m.h / 2) < 0.00001
                )
        )
    );
    return [...masks, ...labels];
}

export async function inspectDrawing(page: PDFPageProxy, sheet: Sheet, words: TextBox[], ctx: DrawingContext) {
    const { width, height } = sheet;
    const pairs = barcodePairs(words);
    const dpi = pairs.length ? 300 : 155;
    const canvas = await bitmap(page, ctx.signal, 15_900_000, sheet.regions, dpi);
    try {
        const { masks, incomplete } = await inspectVisual(canvas, words, width, height, ctx.plan.contacts);
        ctx.signal.throwIfAborted();
        sheet.codesUnavailable = incomplete;
        const heading = reportHeading(words, width);
        const logo = heading && reportLogo(canvas, heading, width, height);
        if (logo) masks.push(logo);
        masks.push(...fittedLabels(canvas, sheet, words, ctx.plan, pairs));
        return masks;
    } finally {
        release(canvas);
    }
}

export async function inspectDrawingScan(canvas: HTMLCanvasElement, masks: Mask[], ctx: DrawingContext) {
    const { width, height } = canvas;
    const brand = masks.some((m) => m.label === 'Report logo' || m.label === 'Branding');
    const original = brand ? undefined : canvas.getContext('2d')!.getImageData(0, 0, width, height);
    clearRules(canvas);
    const items: TextBox[] = [];
    const words = await ctx.recognize(canvas, items);
    let mixedContact = false;
    masks.push(
        ...detect(items, width, height, ctx.plan, {
            onMixed: () => {
                mixedContact = true;
            },
        })
    );
    masks.push(...specificationIssuers(canvas, items, width, height));
    if (original) {
        masks.push(
            ...brandCells(
                original,
                items.filter((t) => !t.word),
                width,
                height,
                ctx.plan.contacts
            )
        );
        const heading = reportHeading(items, width);
        const logo = heading && reportLogo(canvas, heading, width, height);
        if (logo) masks.push(logo);
    }
    let incomplete = false;
    if (ctx.plan.contacts) {
        const read = async (crop: HTMLCanvasElement) => {
            const lines: TextBox[] = [];
            await ctx.recognize(crop, lines);
            return lines;
        };
        const sideways = await scanTitleBlock(canvas, items, read, () => document.createElement('canvas'));
        ctx.signal.throwIfAborted();
        masks.push(...sideways.masks);
        incomplete = sideways.incomplete;
    }
    return { words, incomplete, mixedContact };
}

function contains(a: Region, b: Region) {
    return a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
}

/** Preserve protected covers. Drop contained suggestions, never coalesce
 * neighboring regions across a dimension or an unmarked gap. */
export function combine(regions: Region[], masks: Mask[]) {
    const candidates = uniqueRegions([
        ...regions,
        ...masks.map(({ x, y, w, h }): Region => ({ x, y, width: w, height: h, kind: 'drawing' })),
    ]);
    if (candidates.length > 4000) throw new LocalFileError('large');
    const sorted = candidates
        .slice()
        .sort(
            (a, b) => Number(b.kind === 'cover') - Number(a.kind === 'cover') || b.width * b.height - a.width * a.height
        );
    const kept: Region[] = [];
    for (const r of sorted) {
        // An optional panel may be removed later. Never discard an explicit
        // search hit or configured template simply because it is inside one.
        const configured = r.kind === 'term' || r.kind === 'template';
        if (r.kind !== 'cover' && kept.some((k) => (!configured || k.kind === 'cover') && contains(k, r))) continue;
        kept.push(r);
    }
    const keep = new Set(kept);
    return candidates.filter((r) => keep.has(r));
}
