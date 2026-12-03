/**
 * The 'layout' view of pptx.inspect, as compact text lines for the model.
 *
 *   { view: 'layout' }                          overview: slide size, theme, themeCoverage,
 *                                               layouts and backgrounds in use, one line per
 *                                               slide (title, roles, warnings), consistency
 *   { view: 'layout', slides: '2-4' }           every shape of those slides, after a header line
 *                                               (layout, background, margins, warnings) and an
 *                                               under: line (layout/master shapes drawn below)
 *   { view: 'layout', refs: ['s2/7'] }          those shapes, plus their neighbours (near:)
 *   fields: ['text','box','format','notes']     what a shape line holds (default box + format;
 *                                               text is cut to 80 characters unless asked)
 *
 * Detail pages are capped by OFFICE_INSPECT_MAX_CHARS (cursor = next slide index).
 * No package hash or other ids the model does not act on.
 */
import { cursorIndex, inspectCaps } from '../docx/paging.mts';
import { backgroundLabel } from './background.mts';
import { shapeByRef, type Deck, type DeckShape, type DeckSlide, type Underlay } from './deck.mts';
import {
    ALL_FIELDS, boxText, clipText, DEFAULT_FIELDS, FontLegend, isShown, nearEntry, pct, shapeLine, sizeText, slideList, type Field,
} from './layoutText.mts';
import { themeLine } from './theme.mts';

export interface LayoutArgs {
    slides?: string;
    refs?: unknown;
    fields?: unknown;
    cursor?: string;
}

export interface LayoutResult {
    view: 'layout';
    text: string;
    nextCursor: string | null;
}

const HEAD = 'box = x,y,w,h % of slide';

function fieldsOf(raw: unknown): Field[] {
    const asked = Array.isArray(raw) ? raw.filter((f): f is Field => ALL_FIELDS.includes(f as Field)) : [];
    return asked.length ? asked : [...DEFAULT_FIELDS];
}

function roleCounts(slide: DeckSlide): string {
    const counts = new Map<string, number>();
    for (const s of slide.shapes) if (isShown(s)) counts.set(s.role, (counts.get(s.role) ?? 0) + 1);
    return [...counts].map(([role, n]) => (n > 1 ? `${role}×${n}` : role)).join(' ');
}

function warningText(slide: DeckSlide): string {
    const f = slide.facts;
    const parts = [
        f.overlaps.length ? `overlap ${f.overlaps.map(([a, b]) => `${a}×${b}`).join(',')}` : '',
        f.offSlide.length ? `off-slide ${f.offSlide.join(',')}` : '',
        f.overflow.length ? `overflow ${f.overflow.join(',')}` : '',
    ].filter(Boolean);
    return parts.length ? ` ! ${parts.join('; ')}` : '';
}

/** The title of a slide: its title shape, else nothing. */
export function slideTitle(slide: DeckSlide): string {
    return slide.shapes.find((s) => s.role === 'title' && s.text.trim())?.text.split('\n').join(' ') ?? '';
}

function grouped(entries: ReadonlyArray<{ label: string; slide: number }>): string {
    const byLabel = new Map<string, number[]>();
    for (const e of entries) byLabel.set(e.label, [...(byLabel.get(e.label) ?? []), e.slide]);
    return [...byLabel].map(([label, slides]) => `${label} ${slideList(slides)}`).join(' · ');
}

function consistencyLines(deck: Deck): string {
    return deck.consistency.map(({ role, boxes }) => {
        if (boxes.length === 1) return `${role} 1 box ${(boxes[0] as { box: number[] }).box.join(',')}`;
        const shown = boxes.slice(0, 3).map((b) => `${b.box.join(',')} ${slideList(b.slides)}`).join(' · ');
        return `${role} ${boxes.length} boxes: ${shown}${boxes.length > 3 ? ` · +${boxes.length - 3}` : ''}`;
    }).join('; ');
}

/** The overview: one screen about the whole deck, no per-shape detail. */
export function overviewText(deck: Deck): string {
    const hidden = deck.slides.filter((s) => s.hidden).length;
    const c = deck.coverage;
    const lines = [
        `deck ${deck.slides.length} slides${hidden ? ` (${hidden} hidden)` : ''}, ${sizeText(deck.slideSize)}; ${HEAD}`,
        themeLine(deck.theme),
        `themeCoverage ${pct(c.all)}% (fonts ${pct(c.fonts)}%, colours ${pct(c.colors)}%)${c.all < 0.2 ? ': formatting is set directly, a theme change would barely show' : ''}`,
        `layouts: ${deck.layouts.map((l) => `${l.name} ${slideList(l.slides)}`).join(' · ')}`,
        `backgrounds: ${grouped(deck.slides.map((s) => ({ label: backgroundLabel(s.background, s.number), slide: s.number })))}`,
        ...deck.slides.map((s) => `s${s.number}${s.hidden ? ' hidden' : ''} ${JSON.stringify(clipText(slideTitle(s), 60))} ${roleCounts(s)}${warningText(s)}`),
    ];
    const consistency = consistencyLines(deck);
    if (consistency) lines.push(`consistency (whole %): ${consistency}`);
    return lines.join('\n');
}

function slideHeader(slide: DeckSlide): string {
    const bg = slide.background;
    const m = slide.facts.margins;
    return [
        `s${slide.number}${slide.hidden ? ' hidden' : ''}`,
        slide.layout ? `[${slide.layout}]` : '',
        `bg ${backgroundLabel(bg, slide.number)}${bg.sharedBy > 1 ? ` (${bg.sharedBy} slides)` : ''}`,
        bg.showMasterSp ? '' : 'masterShapes=off',
        m ? `margins ${boxText(m)}` : '',
    ].filter(Boolean).join(' ') + warningText(slide);
}

function underEntry(u: Underlay): string {
    return [u.from, u.kind === 'text' && !u.text ? 'shape' : u.kind, boxText(u.box), u.fill ? `fill=${u.fill}` : '', u.text ? JSON.stringify(u.text) : ''].filter(Boolean).join(' ');
}

function slideBlock(slide: DeckSlide, shapes: readonly DeckShape[], fields: readonly Field[], fonts: FontLegend): string {
    const lines = [slideHeader(slide)];
    if (slide.under.length) lines.push(`under: ${slide.under.slice(0, 6).map(underEntry).join(' · ')}${slide.under.length > 6 ? ` · +${slide.under.length - 6}` : ''}`);
    if (fields.includes('notes') && slide.notes) lines.push(`notes: ${JSON.stringify(clipText(slide.notes, 2000))}`);
    for (const s of shapes) lines.push(shapeLine(s, fields, fonts));
    return lines.join('\n');
}

/** Slide numbers named by "1-5", "3" or "2,4-6"; every slide for anything else. */
export function slideNumbers(deck: Deck, spec: unknown): number[] {
    const all = deck.slides.map((s) => s.number);
    if (typeof spec !== 'string' || !spec.trim()) return all;
    const wanted = new Set<number>();
    for (const part of spec.split(',')) {
        const [from, to] = part.split('-').map((x) => Number(x.trim().startsWith('s') ? x.trim().slice(1) : x.trim()));
        const last = to === undefined ? from : to;
        if (!Number.isInteger(from) || !Number.isInteger(last)) continue;
        for (let n = from as number; n <= (last as number) && n <= all.length; n += 1) wanted.add(n);
    }
    return all.filter((n) => wanted.has(n));
}

function detailText(deck: Deck, blocks: ReadonlyArray<{ slide: DeckSlide; shapes: DeckShape[] }>, fields: readonly Field[], cursor: number, extra: (fonts: FontLegend) => string[]): LayoutResult {
    const caps = inspectCaps();
    const fonts = new FontLegend();
    const out: string[] = [`slide ${sizeText(deck.slideSize)}; ${HEAD}`];
    let chars = out[0]?.length ?? 0;
    let at = cursor;
    for (; at < blocks.length; at += 1) {
        const block = blocks[at] as { slide: DeckSlide; shapes: DeckShape[] };
        const text = slideBlock(block.slide, block.shapes, fields, fonts);
        if (caps.maxChars > 0 && at > cursor && chars + text.length > caps.maxChars * 0.9) break;
        out.push(text);
        chars += text.length + 1;
    }
    out.push(...extra(fonts));
    const legend = fonts.line();
    if (legend) out.push(legend);
    return { view: 'layout', text: out.join('\n'), nextCursor: at < blocks.length ? String(at) : null };
}

/** The layout view of a deck (see the header). */
export function layoutView(deck: Deck, args: LayoutArgs = {}): LayoutResult {
    const fields = fieldsOf(args.fields);
    const refs = Array.isArray(args.refs) ? args.refs.filter((r): r is string => typeof r === 'string') : [];
    if (refs.length) {
        const picked = refs.map((r) => shapeByRef(deck, r)).filter((s): s is DeckShape => Boolean(s));
        const unknown = refs.filter((r) => !shapeByRef(deck, r));
        const slides = [...new Set(picked.map((s) => s.slide))].sort((a, b) => a - b);
        const blocks = slides.map((n) => ({ slide: deck.slides[n - 1] as DeckSlide, shapes: picked.filter((s) => s.slide === n) }));
        return detailText(deck, blocks, fields, 0, () => {
            const near = blocks.flatMap((b) => b.slide.shapes.filter((s) => isShown(s) && !picked.includes(s) && s.role !== 'background').slice(0, 6).map(nearEntry));
            return [near.length ? `near: ${near.join(' · ')}` : '', unknown.length ? `unknown refs: ${unknown.join(', ')}` : ''].filter(Boolean);
        });
    }
    if (args.slides === undefined) return { view: 'layout', text: overviewText(deck), nextCursor: null };
    const blocks = slideNumbers(deck, args.slides).map((n) => {
        const slide = deck.slides[n - 1] as DeckSlide;
        return { slide, shapes: slide.shapes.filter(isShown) };
    });
    return detailText(deck, blocks, fields, cursorIndex(args.cursor), () => []);
}
