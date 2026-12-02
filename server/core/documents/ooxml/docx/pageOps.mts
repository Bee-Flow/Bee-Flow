/**
 * Page setup and theme of a Word document (docx.edit):
 *
 *   set_page_setup   w:pgSz (width, height, orientation) and w:pgMar of the named sections' w:sectPr;
 *                    a table wider than the new text width is reported, with how to fit it
 *   set_theme        a:clrScheme slots and the a:latin of a:majorFont / a:minorFont in word/theme;
 *                    the summary says how much of the document follows the theme fonts
 */
import { A_NS } from '../runText.mts';
import { themeColors, themeFonts } from '../pptx/slideOps.mts';
import { firstChild } from '../xmlSpans.mts';
import { cm, PAGE_SIZES, sectionFacts, tableFacts, type Margins, type SectionFact } from './docFacts.mts';
import { count, docOf, type WordEditContext, type WordOpHandler } from './formatContext.mts';
import { WordArgs } from './opArgs.mts';
import { resolvedRun } from './styleSheet.mts';

const CM = 567;

type MarginSpec = Partial<Record<'top' | 'right' | 'bottom' | 'left' | 'header' | 'footer', number>>;

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** The four margins from a number (all sides) or an object; undefined after a refusal. */
function sideMargins(a: WordArgs, raw: unknown): MarginSpec | undefined {
    if (raw === undefined || raw === null) return {};
    if (typeof raw === 'number') return raw >= 0 && raw <= 20 ? { top: raw, right: raw, bottom: raw, left: raw } : a.fail('"margins" must be centimetres from 0 to 20.');
    if (typeof raw !== 'object' || Array.isArray(raw)) return a.fail('"margins" must be centimetres, or {top, right, bottom, left} in centimetres.');
    const out: MarginSpec = {};
    for (const side of SIDES) {
        const v = (raw as Record<string, unknown>)[side];
        if (v === undefined) continue;
        if (typeof v !== 'number' || !(v >= 0) || v > 20) return a.fail(`"margins.${side}" must be centimetres from 0 to 20.`);
        out[side] = v;
    }
    return out;
}

function readMargins(a: WordArgs): MarginSpec | undefined {
    const out = sideMargins(a, a.op.margins);
    const header = a.cm('header', 20);
    const footer = a.cm('footer', 20);
    if (!out) return undefined;
    return { ...out, ...(header !== undefined ? { header } : {}), ...(footer !== undefined ? { footer } : {}) };
}

function targetSections(a: WordArgs, all: SectionFact[]): SectionFact[] | undefined {
    const raw = a.op.sections ?? a.op.section;
    if (raw === undefined || raw === null || raw === 'all') return all;
    const list = (Array.isArray(raw) ? raw : [raw]).map(Number);
    const bad = list.find((n) => !Number.isInteger(n) || n < 1 || n > all.length);
    if (bad !== undefined) return a.fail(`"sections" names section ${String(bad)}; this document has ${all.length}.`);
    return all.filter((s) => list.includes(s.number));
}

interface PageSpec { size?: [number, number]; sizeName?: string; landscape?: boolean; margins: MarginSpec }

function newSize(s: SectionFact, spec: PageSpec): { w: number; h: number; landscape: boolean } {
    const landscape = spec.landscape ?? s.landscape;
    const [a, b] = spec.size ?? [Math.min(s.width, s.height), Math.max(s.width, s.height)];
    return landscape ? { w: b, h: a, landscape } : { w: a, h: b, landscape };
}

function writeSection(ctx: WordEditContext, s: SectionFact, spec: PageSpec, i: number): number {
    const at = { part: ctx.model.body.part, source: ctx.model.body.doc.source };
    const sectPr = ctx.plan.patch(at, s.sectPr, { label: `the page setup of section ${s.number}` });
    const size = newSize(s, spec);
    if (spec.size || spec.landscape !== undefined) {
        const pgSz = sectPr.child('w:pgSz', i);
        pgSz?.setAttribute('w:w', String(size.w), i);
        pgSz?.setAttribute('w:h', String(size.h), i);
        pgSz?.setAttribute('w:orient', size.landscape ? 'landscape' : null, i);
    }
    const margins: Margins = { ...s.margins };
    for (const [side, value] of Object.entries(spec.margins)) margins[side as keyof Margins] = Math.round(value * CM);
    if (Object.keys(spec.margins).length) {
        const pgMar = sectPr.child('w:pgMar', i);
        for (const [side, value] of Object.entries(margins)) pgMar?.setAttribute(`w:${side}`, String(value), i);
    }
    ctx.changes.sections.add(s.number);
    return size.w - margins.left - margins.right - margins.gutter;
}

function wideTables(ctx: WordEditContext, textWidth: number): string[] {
    return tableFacts(ctx.model).filter((t) => t.width !== undefined && t.width > textWidth + 30)
        .map((t) => `Table ${t.ref} is ${cm(t.width as number)} cm wide, wider than the ${cm(textWidth)} cm between the margins; format_table {refs:["${t.ref}"], width:"page"} fits it.`);
}

function pageSpec(a: WordArgs): PageSpec | undefined {
    const sizeName = a.oneOf('size', Object.keys(PAGE_SIZES));
    const orientation = a.oneOf('orientation', ['portrait', 'landscape'] as const);
    const margins = readMargins(a);
    if (!margins) return undefined;
    if (!a.error && !sizeName && !orientation && !Object.keys(margins).length) return a.fail('give size, orientation or margins.');
    return { margins, ...(sizeName ? { size: PAGE_SIZES[sizeName], sizeName } : {}), ...(orientation ? { landscape: orientation === 'landscape' } : {}) };
}

function pageWords(spec: PageSpec): string {
    const margins = Object.entries(spec.margins).map(([k, v]) => `${k} ${v}`).join(', ');
    const orientation = spec.landscape === undefined ? '' : spec.landscape ? 'landscape' : 'portrait';
    return [spec.sizeName ?? '', orientation, margins ? `margins ${margins} cm` : ''].filter(Boolean).join(', ');
}

export const setPageSetup: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const spec = pageSpec(a);
    const sections = targetSections(a, sectionFacts(ctx.model));
    if (a.error || !spec || !sections) return { error: a.error as string };
    if (!sections.length) return a.refuse('this document has no section properties to change.');
    let narrowest = Number.MAX_SAFE_INTEGER;
    for (const s of sections) narrowest = Math.min(narrowest, writeSection(ctx, s, spec, i));
    for (const warning of wideTables(ctx, narrowest)) ctx.plan.warn(warning);
    return { summary: `Set the page of ${count(sections.length, 'section')} to ${pageWords(spec)}; text width ${cm(narrowest)} cm.`, refs: sections.map((s) => `section ${s.number}`) };
};

/** The share of paragraph styles in use whose font follows the theme. */
function themeShare(ctx: WordEditContext): string {
    const used = new Set(ctx.model.body.paragraphs.map((p) => p.styleId ?? ctx.model.styles.defaultParagraph ?? ''));
    const following = [...used].filter((id) => resolvedRun(ctx.sheet, id).themeFont).length;
    return `${following} of the ${used.size} paragraph styles in use take their font from the theme`;
}

/** The theme part's colour slots and fonts set. */
function writeTheme(ctx: WordEditContext, part: string, colors: Array<[string, string]>, fonts: Array<['majorFont' | 'minorFont', string]>, i: number): void {
    const doc = docOf(ctx, part);
    const at = { part, source: doc.source };
    const elements = firstChild(doc.root, 'themeElements', A_NS);
    const scheme = elements ? firstChild(elements, 'clrScheme', A_NS) : undefined;
    for (const [slot, hex] of colors) {
        const el = scheme ? firstChild(scheme, slot, A_NS) : undefined;
        if (el) ctx.plan.patch(at, el, { label: `theme colour ${slot}` }).child('a:srgbClr', i, { fresh: true })?.setAttribute('val', hex, i);
    }
    const fontScheme = elements ? firstChild(elements, 'fontScheme', A_NS) : undefined;
    for (const [which, face] of fonts) {
        const font = fontScheme ? firstChild(fontScheme, which, A_NS) : undefined;
        const latin = font ? firstChild(font, 'latin', A_NS) : undefined;
        if (latin) ctx.plan.patch(at, latin, { label: `the ${which === 'majorFont' ? 'heading' : 'body'} font of the theme` }).setAttribute('typeface', face, i);
    }
}

export const setTheme: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const colors = themeColors(a);
    const fonts = themeFonts(a);
    const part = ctx.sheet.themePart;
    if (!a.error && !colors.length && !fonts.length) a.fail('give "colors" and/or "fonts".');
    if (!a.error && !part) a.fail('this document has no theme to change; set fonts and colours with set_style instead.');
    if (a.error || !part) return { error: a.error as string };
    writeTheme(ctx, part, colors, fonts, i);
    const what = [...colors.map(([slot, hex]) => `${slot} #${hex}`), ...fonts.map(([w, face]) => `${w === 'majorFont' ? 'headings' : 'body text'} ${face}`)].join(', ');
    return `Changed the theme: ${what}. ${themeShare(ctx)}; text with its own font set is not affected (clear_direct_formatting removes that).`;
};
