/**
 * The conditional formatting rules of a worksheet, read for the grid: each rule with its
 * ranges, its priority, the look it gives (a differential format from styles.xml, resolved to
 * colours) and what it needs to decide a cell.
 *
 *   readRules(root, book, theme)   the rules of the sheet in priority order
 *
 * Kinds read: cellIs (constant operands), top10, aboveAverage, containsText, notContainsText,
 * beginsWith, endsWith, containsBlanks, notContainsBlanks, containsErrors, notContainsErrors,
 * duplicateValues, uniqueValues, colorScale (2 and 3 colours) and dataBar. Expression and
 * time-period rules, and the extended rules kept in extLst, are left out.
 */
import { parseSqref, type CellRange } from './cellRef.mts';
import type { Edge } from './cellLook.mts';
import type { StylesBook } from './styles.mts';
import { colorOf } from './themeColors.mts';
import { attributeValue, childElements, textContent, type XmlElement } from '../xmlSpans.mts';

export interface DxfLook {
    bold?: true; italic?: true; underline?: true; strike?: true;
    color?: string; fill?: string;
    border?: Partial<Record<'top' | 'right' | 'bottom' | 'left', Edge>>;
}

export type Operand = number | string | boolean;
export interface Threshold { type: string; val: number | null }

export interface CfRule {
    type: string;
    ranges: CellRange[];
    priority: number;
    stopIfTrue: boolean;
    look: DxfLook;
    operator?: string;
    operands: Operand[];
    rank?: number;
    percent?: boolean;
    bottom?: boolean;
    above?: boolean;
    equal?: boolean;
    stdDev?: number;
    text?: string;
    thresholds: Threshold[];
    colors: string[];
}

const on = (el: XmlElement | undefined): boolean => {
    if (!el) return false;
    const val = attributeValue(el, 'val');
    return val === undefined || (val !== '0' && val !== 'false' && val !== 'none');
};
const flag = (el: XmlElement, name: string, fallback: boolean): boolean => {
    const v = attributeValue(el, name);
    return v === undefined ? fallback : v === '1' || v === 'true';
};
const child = (el: XmlElement, local: string): XmlElement | undefined => childElements(el, local)[0];

function borderOf(border: XmlElement | undefined, theme: readonly string[]): DxfLook['border'] {
    if (!border) return undefined;
    const out: NonNullable<DxfLook['border']> = {};
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
        const el = child(border, side);
        const style = el ? attributeValue(el, 'style') : undefined;
        if (el && style && style !== 'none') out[side] = { style, color: colorOf(child(el, 'color'), theme) ?? '#000000' };
    }
    return Object.keys(out).length ? out : undefined;
}

/** A differential format as a look: in a dxf a solid fill's colour is its bgColor. */
export function dxfLook(dxf: XmlElement | undefined, theme: readonly string[]): DxfLook {
    const look: DxfLook = {};
    if (!dxf) return look;
    const font = child(dxf, 'font');
    if (font) {
        if (on(child(font, 'b'))) look.bold = true;
        if (on(child(font, 'i'))) look.italic = true;
        if (on(child(font, 'u'))) look.underline = true;
        if (on(child(font, 'strike'))) look.strike = true;
        const color = colorOf(child(font, 'color'), theme);
        if (color) look.color = color;
    }
    const pattern = child(child(dxf, 'fill') ?? dxf, 'patternFill');
    if (pattern && attributeValue(pattern, 'patternType') !== 'none') {
        const color = colorOf(child(pattern, 'bgColor'), theme) ?? colorOf(child(pattern, 'fgColor'), theme);
        if (color) look.fill = color;
    }
    const border = borderOf(child(dxf, 'border'), theme);
    if (border) look.border = border;
    return look;
}

/** A rule operand written as a constant ("2000", "\"Paid\"", TRUE); null for a formula. */
function operandOf(text: string): Operand | null {
    const t = text.trim();
    if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).split('""').join('"');
    const upper = t.toUpperCase();
    if (upper === 'TRUE' || upper === 'FALSE') return upper === 'TRUE';
    const n = t === '' ? Number.NaN : Number(t);
    return Number.isFinite(n) ? n : null;
}

function scaleOf(el: XmlElement, theme: readonly string[]): { thresholds: Threshold[]; colors: string[] } {
    const thresholds = childElements(el, 'cfvo').map((c) => {
        const val = attributeValue(c, 'val');
        const n = val === undefined || val === '' ? Number.NaN : Number(val);
        return { type: attributeValue(c, 'type') ?? 'min', val: Number.isFinite(n) ? n : null };
    });
    const colors = childElements(el, 'color').map((c) => colorOf(c, theme)).filter((c): c is string => Boolean(c));
    return { thresholds, colors };
}

const TEXT_RULES = new Set(['containsText', 'notContainsText', 'beginsWith', 'endsWith']);
const PLAIN_RULES = new Set(['containsBlanks', 'notContainsBlanks', 'containsErrors', 'notContainsErrors', 'duplicateValues', 'uniqueValues']);

/** The kind-specific part of a rule; null when the rule cannot be drawn. */
type Specific = (el: XmlElement, theme: readonly string[], rule: CfRule) => CfRule | null;

const cellIsRule: Specific = (el, _theme, rule) => {
    const operands = childElements(el, 'formula').map((f) => operandOf(textContent(f)));
    if (!operands.length || operands.some((o) => o === null)) return null;
    return { ...rule, operator: attributeValue(el, 'operator') ?? 'equal', operands: operands as Operand[] };
};

const scaleRule: Specific = (el, theme, rule) => {
    const scale = child(el, rule.type);
    if (!scale) return null;
    const { thresholds, colors } = scaleOf(scale, theme);
    if (rule.type === 'dataBar') return colors.length ? { ...rule, thresholds, colors } : null;
    return thresholds.length >= 2 && thresholds.length <= 3 && colors.length >= thresholds.length ? { ...rule, thresholds, colors } : null;
};

const SPECIFIC: Readonly<Record<string, Specific>> = Object.freeze({
    cellIs: cellIsRule,
    top10: (el, _theme, rule) => ({ ...rule, rank: Number(attributeValue(el, 'rank') ?? 10) || 10, percent: flag(el, 'percent', false), bottom: flag(el, 'bottom', false) }),
    aboveAverage: (el, _theme, rule) => ({
        ...rule, above: flag(el, 'aboveAverage', true), equal: flag(el, 'equalAverage', false), stdDev: Number(attributeValue(el, 'stdDev') ?? 0) || 0,
    }),
    colorScale: scaleRule,
    dataBar: scaleRule,
});

function ruleOf(el: XmlElement, ranges: CellRange[], dxfs: readonly XmlElement[], theme: readonly string[]): CfRule | null {
    const type = attributeValue(el, 'type') ?? '';
    const dxfId = attributeValue(el, 'dxfId');
    const rule: CfRule = {
        type, ranges, priority: Number(attributeValue(el, 'priority') ?? 0) || 0, stopIfTrue: flag(el, 'stopIfTrue', false),
        look: dxfId === undefined ? {} : dxfLook(dxfs[Number(dxfId)], theme), operands: [], thresholds: [], colors: [],
    };
    if (TEXT_RULES.has(type)) return { ...rule, text: attributeValue(el, 'text') ?? '' };
    if (PLAIN_RULES.has(type)) return rule;
    const specific = Object.hasOwn(SPECIFIC, type) ? SPECIFIC[type] : undefined;
    return specific ? specific(el, theme, rule) : null;
}

/** The sheet's rules, highest priority (lowest number) first. */
export function readRules(root: XmlElement, book: StylesBook | null, theme: readonly string[]): CfRule[] {
    const dxfs = book ? book.entries('dxf') : [];
    const out: CfRule[] = [];
    for (const block of childElements(root, 'conditionalFormatting')) {
        const ranges = parseSqref(attributeValue(block, 'sqref') ?? '');
        if (!ranges.length) continue;
        for (const el of childElements(block, 'cfRule')) {
            const rule = ruleOf(el, ranges, dxfs, theme);
            if (rule) out.push(rule);
        }
    }
    return out.sort((a, b) => a.priority - b.priority);
}
