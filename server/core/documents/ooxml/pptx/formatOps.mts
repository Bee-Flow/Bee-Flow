/**
 * Text formatting and fills of slide shapes (pptx.edit):
 *
 *   format_text    per run a:rPr (sz in 1/100 pt, b, i, u, a:solidFill, a:latin) and the paragraph's
 *                  a:endParaRPr; per paragraph a:pPr (algn, lvl, a:lnSpc, a:spcBef, a:spcAft, the
 *                  bullet). A colour may name a theme slot, which writes a:schemeClr and so follows a
 *                  theme change. A larger size on a box that shrinks text to fit drops the stale
 *                  fontScale / lnSpcReduction, so PowerPoint measures again.
 *   set_fill_line  p:spPr fill (a:solidFill with an optional a:alpha, or a:noFill) and a:ln (w in EMU,
 *                  fill, a:prstDash). A picture takes a line only.
 *
 * Every change is an element patch (../elementPatch.mts), so a fill, a box and a text format of one
 * shape in one edit are written together, in schema order. Text an operation of this edit rewrites
 * (set_shape_text, replace_text) is not formatted in the same edit.
 */
import { A_NS } from '../runText.mts';
import { attributeValue, childElements, firstChild, type XmlElement } from '../xmlSpans.mts';
import type { ElementPatch, PartText } from '../elementPatch.mts';
import { colorWord, EMU_PER_PT, writeSolidFill, type Color, type LineSpec } from './drawingXml.mts';
import { count, touched, type OpHandler, type PptxEditContext } from './editContext.mts';
import { P_NS } from './model.mts';
import { ALIGN_VALUES, OpArgs } from './opArgs.mts';
import { targetsOf, type ShapeTarget } from './targets.mts';

interface TextFormat {
    paragraphs?: number[];
    font?: string;
    size?: number;
    color?: Color;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    align?: string;
    spaceBefore?: number;
    spaceAfter?: number;
    lineSpacing?: number;
    bullet?: 'none' | 'char' | 'number' | 'inherit';
    level?: number;
}

const RUN_KEYS = ['font', 'size', 'color', 'bold', 'italic', 'underline'] as const;
const PARA_KEYS = ['align', 'spaceBefore', 'spaceAfter', 'lineSpacing', 'bullet', 'level'] as const;

function paragraphList(a: OpArgs): number[] | undefined {
    const raw = a.op.paragraphs;
    if (raw === undefined || raw === null || raw === 'all') return undefined;
    if (Array.isArray(raw) && raw.length && raw.every((n) => Number.isSafeInteger(n) && (n as number) >= 1)) return raw as number[];
    return a.fail('"paragraphs" must be "all" or a list of paragraph numbers from 1 up.');
}

function readFormat(a: OpArgs): TextFormat {
    const f: TextFormat = {};
    const set = <K extends keyof TextFormat>(key: K, value: TextFormat[K] | undefined): void => { if (value !== undefined) f[key] = value; };
    set('paragraphs', paragraphList(a));
    set('font', a.text('font'));
    set('size', a.number('size', { min: 1, max: 400 }));
    const color = a.color('color');
    if (color && color !== 'none') f.color = color;
    set('bold', a.boolean('bold'));
    set('italic', a.boolean('italic'));
    set('underline', a.boolean('underline'));
    const align = a.oneOf('align', Object.keys(ALIGN_VALUES) as Array<keyof typeof ALIGN_VALUES>);
    if (align) f.align = ALIGN_VALUES[align];
    set('spaceBefore', a.number('spaceBefore', { min: 0, max: 400 }));
    set('spaceAfter', a.number('spaceAfter', { min: 0, max: 400 }));
    set('lineSpacing', a.number('lineSpacing', { min: 0.5, max: 5 }));
    set('bullet', a.oneOf('bullet', ['none', 'char', 'number', 'inherit'] as const));
    set('level', a.number('level', { min: 0, max: 8 }));
    if (!a.error && !RUN_KEYS.some((k) => f[k] !== undefined) && !PARA_KEYS.some((k) => f[k] !== undefined)) {
        a.fail('give at least one of font, size, color, bold, italic, underline, align, spaceBefore, spaceAfter, lineSpacing, bullet, level.');
    }
    return f;
}

function applyRun(rPr: ElementPatch | null, f: TextFormat, i: number): void {
    if (!rPr) return;
    if (f.size !== undefined) rPr.setAttribute('sz', String(Math.round(f.size * 100)), i);
    if (f.bold !== undefined) rPr.setAttribute('b', f.bold ? '1' : '0', i);
    if (f.italic !== undefined) rPr.setAttribute('i', f.italic ? '1' : '0', i);
    if (f.underline !== undefined) rPr.setAttribute('u', f.underline ? 'sng' : 'none', i);
    if (f.color) writeSolidFill(rPr, f.color, i);
    if (f.font) rPr.child('a:latin', i)?.setAttribute('typeface', f.font, i);
}

const BULLETS = ['a:buNone', 'a:buAutoNum', 'a:buChar', 'a:buBlip'];

function applyBullet(pPr: ElementPatch, bullet: NonNullable<TextFormat['bullet']>, i: number): void {
    if (bullet === 'inherit') {
        for (const name of BULLETS) pPr.removeChild(name, i);
        return;
    }
    if (bullet === 'none') {
        pPr.child('a:buNone', i);
        return;
    }
    if (bullet === 'char') pPr.child('a:buChar', i, { fresh: true })?.setAttribute('char', '•', i);
    else pPr.child('a:buAutoNum', i, { fresh: true })?.setAttribute('type', 'arabicPeriod', i);
    if (!pPr.element || attributeValue(pPr.element, 'marL') === undefined) {
        pPr.setAttribute('marL', '285750', i);
        pPr.setAttribute('indent', '-285750', i);
    }
}

function applyParagraph(pPr: ElementPatch | null, f: TextFormat, i: number): void {
    if (!pPr) return;
    if (f.align) pPr.setAttribute('algn', f.align, i);
    if (f.level !== undefined) pPr.setAttribute('lvl', String(Math.round(f.level)), i);
    if (f.lineSpacing !== undefined) pPr.child('a:lnSpc', i, { fresh: true })?.child('a:spcPct', i)?.setAttribute('val', String(Math.round(f.lineSpacing * 100000)), i);
    if (f.spaceBefore !== undefined) pPr.child('a:spcBef', i, { fresh: true })?.child('a:spcPts', i)?.setAttribute('val', String(Math.round(f.spaceBefore * 100)), i);
    if (f.spaceAfter !== undefined) pPr.child('a:spcAft', i, { fresh: true })?.child('a:spcPts', i)?.setAttribute('val', String(Math.round(f.spaceAfter * 100)), i);
    if (f.bullet) applyBullet(pPr, f.bullet, i);
}

/** Which operation of this edit already rewrites the shape's text, if any. */
function textOwner(ctx: PptxEditContext, t: ShapeTarget, i: number): number | undefined {
    const claimed = ctx.plan.claims.get(t.shape.el);
    if (claimed !== undefined && claimed !== i) return claimed;
    for (const p of t.shape.paragraphs) {
        const other = ctx.plan.claims.get(p.paragraph) ?? ctx.plan.replacements.get(p.paragraph)?.items[0]?.i;
        if (other !== undefined && other !== i) return other;
    }
    return undefined;
}

function dropStaleShrink(ctx: PptxEditContext, at: PartText, txBody: XmlElement, i: number, label: string): void {
    const bodyPr = firstChild(txBody, 'bodyPr', A_NS);
    const fit = bodyPr ? firstChild(bodyPr, 'normAutofit', A_NS) : undefined;
    if (!fit || (attributeValue(fit, 'fontScale') === undefined && attributeValue(fit, 'lnSpcReduction') === undefined)) return;
    const patch = ctx.plan.patch(at, fit, { label });
    patch.removeAttribute('fontScale', i);
    patch.removeAttribute('lnSpcReduction', i);
}

function formatShape(ctx: PptxEditContext, t: ShapeTarget, f: TextFormat, i: number): void {
    const { slide, shape } = t;
    const txBody = shape.txBody as XmlElement;
    const at = { part: slide.part, source: slide.doc.source };
    const label = `shape "${shape.name}" on slide ${slide.number}`;
    const ps = childElements(txBody, 'p', A_NS);
    const chosen = f.paragraphs ? f.paragraphs.map((k) => ps[k - 1]).filter((p): p is XmlElement => Boolean(p)) : ps;
    const runs = RUN_KEYS.some((k) => f[k] !== undefined);
    for (const p of chosen) {
        for (const child of runs ? childElements(p) : []) {
            if (child.uri !== A_NS) continue;
            if (child.local === 'r' || child.local === 'fld' || child.local === 'br') applyRun(ctx.plan.ensure(at, child, 'a:rPr', i, { label }), f, i);
            else if (child.local === 'endParaRPr') applyRun(ctx.plan.patch(at, child, { label }), f, i);
        }
        if (PARA_KEYS.some((k) => f[k] !== undefined)) applyParagraph(ctx.plan.ensure(at, p, 'a:pPr', i, { label }), f, i);
    }
    if (f.size !== undefined) dropStaleShrink(ctx, at, txBody, i, label);
}

const yesNo = (v: boolean | undefined, yes: string): string => (v === undefined ? '' : v ? yes : `not ${yes}`);
const when = <T,>(v: T | undefined, say: (v: T) => string): string => (v === undefined ? '' : say(v));

function formatWords(f: TextFormat): string {
    const alignWord = (v: string): string => `aligned ${Object.entries(ALIGN_VALUES).find(([, x]) => x === v)?.[0] ?? v}`;
    return [
        when(f.font, (v) => `font ${v}`), when(f.size, (v) => `${v} pt`), when(f.color, (v) => `colour ${colorWord(v)}`),
        yesNo(f.bold, 'bold'), yesNo(f.italic, 'italic'), yesNo(f.underline, 'underlined'), when(f.align, alignWord),
        when(f.spaceBefore, (v) => `${v} pt before`), when(f.spaceAfter, (v) => `${v} pt after`), when(f.lineSpacing, (v) => `line spacing ${v}`),
        when(f.bullet, (v) => `bullets ${v}`), when(f.level, (v) => `level ${v}`),
    ].filter(Boolean).join(', ');
}

export const formatText: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const targets = targetsOf(ctx, a);
    const f = readFormat(a);
    if (a.error || !targets) return { error: a.error as string };
    const explicit = Array.isArray(op.refs) || typeof op.refs === 'string' || op.shape !== undefined;
    const refs: string[] = [];
    for (const t of targets) {
        if (t.kind !== 'shape') continue;
        if (!t.shape.txBody) {
            if (explicit) return a.refuse(`${t.ref} is a ${t.deck?.role ?? t.shape.kind} without text; format_text changes text. Use set_fill_line for its fill or line.`);
            continue;
        }
        const owner = textOwner(ctx, t, i);
        if (owner !== undefined) return { error: `Operation ${owner} sets the text of ${t.ref} and operation ${i} its format. Make the text change in this edit and the format change in the next one.` };
        formatShape(ctx, t, f, i);
        refs.push(touched(ctx, t.slide, t.shape.id));
    }
    if (!refs.length) return a.refuse('none of the named shapes holds text.');
    return { summary: `Formatted the text of ${count(refs)}: ${formatWords(f)}.`, refs };
};

function writeLine(spPr: ElementPatch, line: LineSpec | 'none', i: number): void {
    const ln = spPr.child('a:ln', i);
    if (!ln) return;
    if (line === 'none') {
        ln.child('a:noFill', i);
        return;
    }
    if (line.widthPt !== undefined) ln.setAttribute('w', String(Math.round(line.widthPt * EMU_PER_PT)), i);
    if (line.color) writeSolidFill(ln, line.color, i);
    if (line.dash) ln.child('a:prstDash', i, { fresh: true })?.setAttribute('val', line.dash, i);
}

function fillWords(fill: Color | 'none' | undefined, line: LineSpec | 'none' | undefined): string {
    const parts = [
        fill === 'none' ? 'no fill' : fill ? `fill ${colorWord(fill)}` : '',
        line === 'none' ? 'no line' : line ? `line ${[line.color ? colorWord(line.color) : '', line.widthPt !== undefined ? `${line.widthPt} pt` : '', line.dash ?? ''].filter(Boolean).join(' ')}` : '',
    ];
    return parts.filter(Boolean).join(', ');
}

interface FillSpec { fill: Color | 'none' | undefined; line: LineSpec | 'none' | undefined; transparency: number | undefined }

const takesNoFill = (t: ShapeTarget): boolean => ['picture', 'media', 'connector'].includes(t.shape.kind);

/** Why a shape takes no fill or line here, or null. */
function fillRefusal(t: ShapeTarget, spec: FillSpec): string | null {
    const what = `${t.ref} is a ${t.deck?.role ?? t.shape.kind}`;
    if (t.shape.el.local === 'graphicFrame') return `${what}; its fill and line are set inside the table or chart.`;
    if (spec.fill !== undefined && spec.line === undefined && takesNoFill(t)) return `${what}; it takes a line, not a fill.`;
    return null;
}

function writeFill(spPr: ElementPatch, fill: FillSpec['fill'], transparency: number | undefined, i: number): void {
    if (fill === 'none') spPr.child('a:noFill', i);
    else if (fill) writeSolidFill(spPr, fill, i, transparency === undefined ? undefined : 1 - transparency);
}

/** Fill and line on one shape; a sentence when the shape takes neither. */
function fillTarget(ctx: PptxEditContext, t: ShapeTarget, spec: FillSpec, i: number): string | null {
    const refusal = fillRefusal(t, spec);
    if (refusal) return refusal;
    const { slide, shape } = t;
    const at = { part: slide.part, source: slide.doc.source };
    const label = `shape "${shape.name}" on slide ${slide.number}`;
    const spPrEl = firstChild(shape.el, 'spPr', P_NS);
    const spPr = spPrEl ? ctx.plan.patch(at, spPrEl, { label }) : ctx.plan.ensure(at, shape.el, 'p:spPr', i, { label });
    if (!spPr) return null;
    if (!takesNoFill(t)) writeFill(spPr, spec.fill, spec.transparency, i);
    if (spec.line) writeLine(spPr, spec.line, i);
    return null;
}

export const setFillLine: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const targets = targetsOf(ctx, a);
    const spec: FillSpec = { fill: a.color('fill', { none: true }), transparency: a.number('transparency', { min: 0, max: 1 }), line: a.line('line') };
    if (!a.error && spec.fill === undefined && spec.line === undefined) a.fail('give "fill", "line" or both.');
    if (a.error || !targets) return { error: a.error as string };
    const refs: string[] = [];
    for (const t of targets) {
        if (t.kind !== 'shape') continue;
        const refused = fillTarget(ctx, t, spec, i);
        if (refused) return a.refuse(refused);
        refs.push(touched(ctx, t.slide, t.shape.id));
    }
    return { summary: `Set ${fillWords(spec.fill, spec.line)} on ${count(refs)}.`, refs };
};
