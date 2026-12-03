/**
 * The text formatting a shape shows, resolved through PowerPoint's chain: the
 * run (a:rPr), the shape's own list style, its p:style font reference, the
 * layout and master placeholders it inherits from, the master's text styles
 * (titleStyle for titles, bodyStyle for other placeholders, otherStyle for
 * plain text boxes) and the theme. Per shape: the dominant face, size, bold and
 * colour over its characters, the dominant alignment and bullet over its
 * paragraphs, and which of these are inherited rather than set on the shape.
 * Every run is also a themeCoverage sample (./theme.mts).
 */
import { A_NS } from '../runText.mts';
import { firstChild, type XmlElement } from '../xmlSpans.mts';
import { inheritedFrom } from './geometry.mts';
import type { PptxLayout, PptxMaster, PptxShape } from './model.mts';
import {
    levelProps, P_NS, paragraphLevel, readColor, readParaProps, readRunProps, type Bullet, type ColorRef, type ParaProps, type RunProps,
} from './shapeProps.mts';
import { resolveColor, resolveFace, type CoverageSample, type PptxTheme } from './theme.mts';

export type FontProp = 'face' | 'size' | 'bold' | 'color' | 'align';

export interface TextLook {
    face?: string;
    size?: number;
    bold: boolean;
    /** #RRGGBB. */
    color?: string;
    align: string;
    bullet?: Bullet;
    /** Highest paragraph level used (0-based), when above 0. */
    maxLevel?: number;
    /** The properties that come from the layout, master or theme, not from the shape. */
    inherited: FontProp[];
}

interface Source { props: RunProps & ParaProps; own: boolean }

/** The list styles that apply to the shape at `level`, nearest first, each marked own or inherited. */
function levelSources(shape: PptxShape, layout: PptxLayout | undefined, master: PptxMaster | undefined, level: number): Source[] {
    const lvl = (lst: XmlElement | undefined, own: boolean): Source[] => {
        const el = levelProps(lst, level);
        return el ? [{ props: { ...readRunProps(firstChild(el, 'defRPr', A_NS)), ...readParaProps(el) }, own }] : [];
    };
    const lstOf = (s: PptxShape | undefined): XmlElement | undefined => (s?.txBody ? firstChild(s.txBody, 'lstStyle', A_NS) : undefined);
    const out: Source[] = [...lvl(lstOf(shape), true)];
    const style = firstChild(shape.el, 'style', P_NS);
    const fontRef = style ? firstChild(style, 'fontRef', A_NS) : undefined;
    if (fontRef) {
        const idx = fontRef.attributes.find((a) => a.local === 'idx')?.value;
        const color = readColor(fontRef);
        out.push({ props: { ...(idx === 'major' ? { face: '+mj-lt' } : idx === 'minor' ? { face: '+mn-lt' } : {}), ...(color ? { color } : {}) }, own: true });
    }
    const from = inheritedFrom(shape, layout, master);
    out.push(...lvl(lstOf(from.layout), false), ...lvl(lstOf(from.master), false));
    const type = shape.placeholder?.type;
    const styleName = !type ? 'otherStyle' : type === 'title' || type === 'ctrTitle' ? 'titleStyle' : ['body', 'obj', 'subTitle'].includes(type) ? 'bodyStyle' : 'otherStyle';
    const txStyle = master?.txStyles ? firstChild(master.txStyles, styleName, P_NS) : undefined;
    out.push(...lvl(txStyle, false));
    return out;
}

function pick<K extends keyof (RunProps & ParaProps)>(sources: readonly Source[], key: K): { value: (RunProps & ParaProps)[K]; own: boolean } | undefined {
    const hit = sources.find((s) => s.props[key] !== undefined);
    return hit ? { value: hit.props[key], own: hit.own } : undefined;
}

class Tally<T> {
    private counts = new Map<string, { value: T; weight: number; own: boolean }>();

    add(value: T, own: boolean, weight: number): void {
        const key = `${JSON.stringify(value)}|${own}`;
        const known = this.counts.get(key);
        if (known) known.weight += weight;
        else this.counts.set(key, { value, own, weight });
    }

    top(): { value: T; own: boolean } | undefined {
        let best: { value: T; weight: number; own: boolean } | undefined;
        for (const entry of this.counts.values()) if (!best || entry.weight > best.weight) best = entry;
        return best;
    }
}

export interface StyleContext {
    layout: PptxLayout | undefined;
    master: PptxMaster | undefined;
    theme: PptxTheme;
    clrMap: Record<string, string>;
}

interface Tallies {
    face: Tally<string | undefined>;
    size: Tally<number | undefined>;
    bold: Tally<boolean>;
    color: Tally<string | undefined>;
    align: Tally<string>;
    bullet: Tally<Bullet>;
}

function runsOf(p: XmlElement): XmlElement[] {
    return p.children.filter((c): c is XmlElement => c.kind === 'element' && c.uri === A_NS && (c.local === 'r' || c.local === 'fld'));
}

function textLength(run: XmlElement): number {
    const t = firstChild(run, 't', A_NS);
    return t ? t.children.reduce((n, c) => n + (c.kind === 'text' ? c.text.length : 0), 0) : 0;
}

/** A property from the run itself, else from the nearest list style that sets it. */
function valueOf<K extends keyof RunProps & keyof (RunProps & ParaProps)>(run: RunProps, sources: readonly Source[], key: K): { value: unknown; own: boolean } {
    if (run[key] !== undefined) return { value: run[key], own: true };
    return pick(sources, key) ?? { value: undefined, own: false };
}

interface RunTally { t: Tallies; ctx: StyleContext; samples: CoverageSample[] }

function tallyRun(acc: RunTally, run: RunProps, sources: readonly Source[], weight: number): void {
    const { t, ctx } = acc;
    const face = valueOf(run, sources, 'face');
    const size = valueOf(run, sources, 'size');
    const bold = valueOf(run, sources, 'bold');
    const color = valueOf(run, sources, 'color');
    const shownFace = resolveFace(face.value as string | undefined, ctx.theme);
    const colorRef = (color.value as ColorRef | undefined) ?? { scheme: 'tx1' };
    t.face.add(shownFace.face, face.own, weight);
    t.size.add((size.value as number | undefined) ?? 18, size.own, weight);
    t.bold.add(Boolean(bold.value), bold.own, weight);
    t.color.add(resolveColor(colorRef, ctx.theme, ctx.clrMap), color.own, weight);
    acc.samples.push({ kind: 'run', fontThemed: shownFace.themed, colorThemed: Boolean(colorRef.scheme) });
}

function tallyParagraph(acc: RunTally, shape: PptxShape, paragraph: XmlElement, level: number): void {
    const sources = levelSources(shape, acc.ctx.layout, acc.ctx.master, level);
    const pPr = readParaProps(firstChild(paragraph, 'pPr', A_NS));
    const align = pPr.align !== undefined ? { value: pPr.align, own: true } : pick(sources, 'align');
    acc.t.align.add((align?.value as string | undefined) ?? 'l', align?.own ?? false, 1);
    const bullet = pPr.bullet !== undefined ? { value: pPr.bullet, own: true } : pick(sources, 'bullet');
    acc.t.bullet.add((bullet?.value as Bullet | undefined) ?? 'none', bullet?.own ?? false, 1);
    for (const run of runsOf(paragraph)) {
        const weight = textLength(run);
        if (weight) tallyRun(acc, readRunProps(firstChild(run, 'rPr', A_NS)), sources, weight);
    }
}

/** The look of a text shape; undefined for a shape without text. Runs are added to `samples`. */
export function textLook(shape: PptxShape, ctx: StyleContext, samples: CoverageSample[]): TextLook | undefined {
    if (!shape.txBody || !shape.paragraphs.some((p) => p.text.trim())) return undefined;
    const t: Tallies = { face: new Tally(), size: new Tally(), bold: new Tally(), color: new Tally(), align: new Tally(), bullet: new Tally() };
    const acc: RunTally = { t, ctx, samples };
    let maxLevel = 0;
    for (const para of shape.paragraphs) {
        if (!para.text.trim()) continue;
        const level = paragraphLevel(para.paragraph);
        maxLevel = Math.max(maxLevel, level);
        tallyParagraph(acc, shape, para.paragraph, level);
    }
    return lookOf(t, maxLevel);
}

function lookOf(t: Tallies, maxLevel: number): TextLook {
    const inherited: FontProp[] = [];
    const take = <T,>(name: FontProp, tally: Tally<T>): T | undefined => {
        const top = tally.top();
        if (top && !top.own) inherited.push(name);
        return top?.value;
    };
    const face = take('face', t.face);
    const size = take('size', t.size);
    const bold = take('bold', t.bold) ?? false;
    const color = take('color', t.color);
    const align = take('align', t.align) ?? 'l';
    const bullet = t.bullet.top()?.value;
    return {
        ...(face ? { face } : {}), ...(size !== undefined ? { size } : {}), bold, ...(color ? { color } : {}), align,
        ...(bullet && bullet !== 'none' ? { bullet } : {}), ...(maxLevel ? { maxLevel } : {}), inherited,
    };
}
