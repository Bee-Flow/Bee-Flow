/**
 * Word formatting read into plain values, and written back as compact text.
 *
 *   readRunLook(rPr, theme)    font, size (pt), colour, bold, italic, underline, highlight of one w:rPr
 *   readParaLook(pPr)          alignment, spacing (pt, line as a multiple or "12pt exact"), indents (cm),
 *                              keep with next, page break before of one w:pPr
 *   mergeRun / mergePara       a later level over an earlier one (defaults, styles, direct)
 *   runText / paraText         "Calibri 11 #000000 bold", "before 12 after 6 line 1.15 center"
 *
 * Theme fonts (w:asciiTheme="majorHAnsi") resolve to the theme's major or minor face, marked with
 * a trailing "*" in the text; theme colours (w:themeColor="accent1") keep the slot name.
 */
import type { XmlElement } from '../xmlSpans.mts';
import { isOn, wAttr, wChild } from './wordXml.mts';

export interface WordTheme { major?: string; minor?: string; colors: Record<string, string> }

export interface RunLook {
    font?: string;
    /** The font comes from the theme (major or minor). */
    themeFont?: 'major' | 'minor';
    size?: number;
    /** "#RRGGBB", "auto", or a theme slot ("accent1"). */
    color?: string;
    bold?: boolean;
    italic?: boolean;
    underline?: string;
    highlight?: string;
}

export interface ParaLook {
    align?: string;
    before?: number;
    after?: number;
    /** A multiple of single spacing (1.15), or points with a rule ("12pt exact", "14pt min"). */
    line?: number | string;
    indentLeft?: number;
    firstLine?: number;
    keepNext?: boolean;
    pageBreakBefore?: boolean;
}

const TWIPS_PER_PT = 20;
const TWIPS_PER_CM = 567;

/** A number attribute of a w: element, or undefined. */
export function wNumber(el: XmlElement | undefined, local: string): number | undefined {
    const raw = el ? wAttr(el, local) : undefined;
    const n = raw === undefined || raw === '' ? Number.NaN : Number(raw);
    return Number.isFinite(n) ? n : undefined;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;

function themeFace(rFonts: XmlElement, theme: WordTheme): Pick<RunLook, 'font' | 'themeFont'> | undefined {
    const ref = wAttr(rFonts, 'asciiTheme') ?? wAttr(rFonts, 'hAnsiTheme');
    if (!ref) return undefined;
    const which = ref.startsWith('major') ? 'major' : 'minor';
    const face = theme[which];
    return face ? { font: face, themeFont: which } : { themeFont: which };
}

function fontOf(rPr: XmlElement, theme: WordTheme): Pick<RunLook, 'font' | 'themeFont'> {
    const rFonts = wChild(rPr, 'rFonts');
    if (!rFonts) return {};
    const fromTheme = themeFace(rFonts, theme);
    if (fromTheme) return fromTheme;
    const face = wAttr(rFonts, 'ascii') ?? wAttr(rFonts, 'hAnsi');
    return face ? { font: face } : {};
}

function colorOf(rPr: XmlElement): string | undefined {
    const color = wChild(rPr, 'color');
    if (!color) return undefined;
    const slot = wAttr(color, 'themeColor');
    if (slot) return slot;
    const val = wAttr(color, 'val');
    if (!val) return undefined;
    return val === 'auto' ? 'auto' : `#${val.toUpperCase()}`;
}

function toggle(rPr: XmlElement, local: string): boolean | undefined {
    const el = wChild(rPr, local);
    return el ? isOn(el) : undefined;
}

/** The look one w:rPr sets (only what it names). */
export function readRunLook(rPr: XmlElement | undefined, theme: WordTheme): RunLook {
    if (!rPr) return {};
    const out: RunLook = { ...fontOf(rPr, theme) };
    const sz = wNumber(wChild(rPr, 'sz'), 'val');
    if (sz !== undefined) out.size = sz / 2;
    const color = colorOf(rPr);
    if (color) out.color = color;
    const bold = toggle(rPr, 'b');
    if (bold !== undefined) out.bold = bold;
    const italic = toggle(rPr, 'i');
    if (italic !== undefined) out.italic = italic;
    const u = wChild(rPr, 'u');
    if (u) out.underline = wAttr(u, 'val') ?? 'single';
    const highlight = wChild(rPr, 'highlight');
    if (highlight) out.highlight = wAttr(highlight, 'val') ?? 'yellow';
    return out;
}

function lineOf(spacing: XmlElement): number | string | undefined {
    const line = wNumber(spacing, 'line');
    if (line === undefined) return undefined;
    const rule = wAttr(spacing, 'lineRule') ?? 'auto';
    if (rule === 'auto') return round2(line / 240);
    return `${round1(line / TWIPS_PER_PT)}pt ${rule === 'exact' ? 'exact' : 'min'}`;
}

function spacingOf(pPr: XmlElement): Pick<ParaLook, 'before' | 'after' | 'line'> {
    const spacing = wChild(pPr, 'spacing');
    if (!spacing) return {};
    const out: Pick<ParaLook, 'before' | 'after' | 'line'> = {};
    const before = wNumber(spacing, 'before');
    if (before !== undefined) out.before = round1(before / TWIPS_PER_PT);
    const after = wNumber(spacing, 'after');
    if (after !== undefined) out.after = round1(after / TWIPS_PER_PT);
    const line = lineOf(spacing);
    if (line !== undefined) out.line = line;
    return out;
}

function indentOf(pPr: XmlElement): Pick<ParaLook, 'indentLeft' | 'firstLine'> {
    const ind = wChild(pPr, 'ind');
    if (!ind) return {};
    const out: Pick<ParaLook, 'indentLeft' | 'firstLine'> = {};
    const left = wNumber(ind, 'left') ?? wNumber(ind, 'start');
    if (left !== undefined) out.indentLeft = round2(left / TWIPS_PER_CM);
    const first = wNumber(ind, 'firstLine');
    const hanging = wNumber(ind, 'hanging');
    if (first !== undefined) out.firstLine = round2(first / TWIPS_PER_CM);
    else if (hanging !== undefined) out.firstLine = -round2(hanging / TWIPS_PER_CM);
    return out;
}

const ALIGN_WORDS: Readonly<Record<string, string>> = Object.freeze({ both: 'justify', start: 'left', end: 'right', distribute: 'justify' });

/** The look one w:pPr sets (only what it names). */
export function readParaLook(pPr: XmlElement | undefined): ParaLook {
    if (!pPr) return {};
    const out: ParaLook = { ...spacingOf(pPr), ...indentOf(pPr) };
    const jcEl = wChild(pPr, 'jc');
    const jc = jcEl ? wAttr(jcEl, 'val') : undefined;
    if (jc) out.align = ALIGN_WORDS[jc] ?? jc;
    const keep = toggle(pPr, 'keepNext');
    if (keep !== undefined) out.keepNext = keep;
    const pageBreak = toggle(pPr, 'pageBreakBefore');
    if (pageBreak !== undefined) out.pageBreakBefore = pageBreak;
    return out;
}

/** `over` on top of `base`: what `over` names wins. */
export function mergeRun(base: RunLook, over: RunLook): RunLook {
    const out = { ...base, ...over };
    if (over.font && !over.themeFont) delete out.themeFont;
    return out;
}

export function mergePara(base: ParaLook, over: ParaLook): ParaLook {
    return { ...base, ...over };
}

/** "Calibri* 11 #000000 bold italic u" (* = theme font). */
export function runText(look: RunLook): string {
    const parts: string[] = [];
    if (look.font) parts.push(`${look.font}${look.themeFont ? '*' : ''}`);
    else if (look.themeFont) parts.push(`theme-${look.themeFont}`);
    if (look.size !== undefined) parts.push(String(look.size));
    if (look.color) parts.push(look.color);
    if (look.bold) parts.push('bold');
    if (look.italic) parts.push('italic');
    if (look.underline && look.underline !== 'none') parts.push('underline');
    if (look.highlight && look.highlight !== 'none') parts.push(`highlight ${look.highlight}`);
    return parts.join(' ');
}

/** "before 12 after 6 line 1.15 center indent 1.27" (points, cm). */
export function paraText(look: ParaLook): string {
    const parts: string[] = [];
    if (look.before !== undefined) parts.push(`before ${look.before}`);
    if (look.after !== undefined) parts.push(`after ${look.after}`);
    if (look.line !== undefined) parts.push(`line ${look.line}`);
    if (look.align) parts.push(look.align);
    if (look.indentLeft) parts.push(`indent ${look.indentLeft}`);
    if (look.firstLine) parts.push(`${look.firstLine > 0 ? 'first' : 'hanging'} ${Math.abs(look.firstLine)}`);
    if (look.keepNext) parts.push('keepNext');
    if (look.pageBreakBefore) parts.push('pageBreakBefore');
    return parts.join(' ');
}
