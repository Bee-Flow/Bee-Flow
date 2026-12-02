/**
 * Run and paragraph formatting read from an operation and written into a w:rPr / w:pPr patch
 * (a style's, a paragraph's or a run's), in schema order through ../elementPatch.mts.
 *
 *   readRunSpec(a) / readParaSpec(a)       the fields of set_style, format_runs, format_paragraph
 *   writeRun(rPr, spec, i, theme)          w:rFonts (theme fonts as w:asciiTheme…), w:b/w:bCs,
 *                                          w:i/w:iCs, w:color (w:themeColor for a slot), w:sz/w:szCs,
 *                                          w:u, w:highlight
 *   writePara(pPr, spec, i)                w:keepNext, w:pageBreakBefore, w:spacing (twips; line in
 *                                          240ths with lineRule auto), w:ind, w:jc
 *   specWords(run, para)                   "Calibri 11 bold, after 8pt" for a summary
 */
import type { ElementPatch } from '../elementPatch.mts';
import type { Color } from '../pptx/drawingXml.mts';
import type { WordTheme } from './look.mts';
import type { WordArgs } from './opArgs.mts';

export interface RunSpec { font?: string; size?: number; color?: Color; bold?: boolean; italic?: boolean; underline?: boolean; highlight?: string }
export interface ParaSpec {
    align?: 'left' | 'center' | 'right' | 'justify';
    before?: number;
    after?: number;
    line?: number;
    indentLeft?: number;
    firstLine?: number;
    keepNext?: boolean;
    pageBreakBefore?: boolean;
}

const HIGHLIGHTS = ['yellow', 'green', 'cyan', 'magenta', 'blue', 'red', 'darkBlue', 'darkCyan', 'darkGreen', 'darkMagenta', 'darkRed', 'darkYellow', 'darkGray', 'lightGray', 'black', 'white', 'none'] as const;
const JC: Readonly<Record<string, string>> = Object.freeze({ left: 'left', center: 'center', right: 'right', justify: 'both' });

/** Word's name of a theme colour slot (w:themeColor). */
const THEME_COLOR: Readonly<Record<string, string>> = Object.freeze({
    tx1: 'text1', bg1: 'background1', tx2: 'text2', bg2: 'background2', dk1: 'dark1', lt1: 'light1', dk2: 'dark2', lt2: 'light2',
    hlink: 'hyperlink', folHlink: 'followedHyperlink',
});
/** The theme slot whose hex a Word theme colour shows (text1 is dark 1 in the default mapping). */
const SLOT_HEX: Readonly<Record<string, string>> = Object.freeze({ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' });

const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export function readRunSpec(a: WordArgs, options: { highlight?: boolean } = {}): RunSpec {
    const color = a.color('color');
    return defined({
        font: a.text('font'),
        size: a.number('size', { min: 1, max: 400 }),
        color: color === 'none' ? undefined : color,
        bold: a.boolean('bold'),
        italic: a.boolean('italic'),
        underline: a.boolean('underline'),
        highlight: options.highlight ? a.oneOf('highlight', HIGHLIGHTS) : undefined,
    });
}

export function readParaSpec(a: WordArgs): ParaSpec {
    return defined({
        align: a.oneOf('align', ['left', 'center', 'right', 'justify'] as const),
        before: a.number('spaceBefore', { min: 0, max: 1584 }),
        after: a.number('spaceAfter', { min: 0, max: 1584 }),
        line: a.number('lineSpacing', { min: 0.5, max: 10 }),
        indentLeft: a.cm('indentLeft', 50, -20),
        firstLine: a.cm('firstLine', 20, -20),
        keepNext: a.boolean('keepWithNext'),
        pageBreakBefore: a.boolean('pageBreakBefore'),
    });
}

export const isEmpty = (spec: object): boolean => Object.keys(spec).length === 0;

/** A colour as w:val (hex) and w:themeColor (for a slot). */
export function wordColor(color: Color, theme: WordTheme): { val: string; themeColor: string | null } {
    if ('hex' in color) return { val: color.hex, themeColor: null };
    const slot = color.scheme;
    return { val: theme.colors[SLOT_HEX[slot] ?? slot] ?? '000000', themeColor: THEME_COLOR[slot] ?? slot };
}

function writeFont(rPr: ElementPatch, font: string, i: number): void {
    const rFonts = rPr.child('w:rFonts', i);
    const lower = font.toLowerCase();
    if (lower === 'major' || lower === 'minor') {
        for (const [attr, val] of [['w:asciiTheme', `${lower}HAnsi`], ['w:hAnsiTheme', `${lower}HAnsi`], ['w:cstheme', `${lower}Bidi`]]) rFonts?.setAttribute(attr as string, val as string, i);
        for (const attr of ['w:ascii', 'w:hAnsi', 'w:cs']) rFonts?.removeAttribute(attr, i);
        return;
    }
    for (const attr of ['w:ascii', 'w:hAnsi', 'w:cs']) rFonts?.setAttribute(attr, font, i);
    for (const attr of ['w:asciiTheme', 'w:hAnsiTheme', 'w:cstheme']) rFonts?.removeAttribute(attr, i);
}

function writeToggle(rPr: ElementPatch, names: readonly string[], on: boolean, i: number): void {
    for (const name of names) rPr.child(name, i)?.setAttribute('w:val', on ? null : '0', i);
}

function writeColor(rPr: ElementPatch, color: Color, theme: WordTheme, i: number): void {
    const { val, themeColor } = wordColor(color, theme);
    const el = rPr.child('w:color', i, { fresh: true });
    el?.setAttribute('w:val', val, i);
    if (themeColor) el?.setAttribute('w:themeColor', themeColor, i);
}

export function writeRun(rPr: ElementPatch | null, spec: RunSpec, i: number, theme: WordTheme): void {
    if (!rPr) return;
    if (spec.font) writeFont(rPr, spec.font, i);
    if (spec.bold !== undefined) writeToggle(rPr, ['w:b', 'w:bCs'], spec.bold, i);
    if (spec.italic !== undefined) writeToggle(rPr, ['w:i', 'w:iCs'], spec.italic, i);
    if (spec.color) writeColor(rPr, spec.color, theme, i);
    if (spec.size !== undefined) {
        const half = String(Math.round(spec.size * 2));
        rPr.child('w:sz', i)?.setAttribute('w:val', half, i);
        rPr.child('w:szCs', i)?.setAttribute('w:val', half, i);
    }
    if (spec.underline !== undefined) rPr.child('w:u', i)?.setAttribute('w:val', spec.underline ? 'single' : 'none', i);
    if (spec.highlight === 'none') rPr.removeChild('w:highlight', i);
    else if (spec.highlight) rPr.child('w:highlight', i)?.setAttribute('w:val', spec.highlight, i);
}

const twips = (pt: number): string => String(Math.round(pt * 20));
const cmTwips = (cm: number): string => String(Math.round(cm * 567));

function writeSpacing(pPr: ElementPatch, spec: ParaSpec, i: number): void {
    if (spec.before === undefined && spec.after === undefined && spec.line === undefined) return;
    const spacing = pPr.child('w:spacing', i);
    if (spec.before !== undefined) {
        spacing?.setAttribute('w:before', twips(spec.before), i);
        spacing?.removeAttribute('w:beforeAutospacing', i);
        spacing?.removeAttribute('w:beforeLines', i);
    }
    if (spec.after !== undefined) {
        spacing?.setAttribute('w:after', twips(spec.after), i);
        spacing?.removeAttribute('w:afterAutospacing', i);
        spacing?.removeAttribute('w:afterLines', i);
    }
    if (spec.line !== undefined) {
        spacing?.setAttribute('w:line', String(Math.round(spec.line * 240)), i);
        spacing?.setAttribute('w:lineRule', 'auto', i);
    }
}

function writeIndent(pPr: ElementPatch, spec: ParaSpec, i: number): void {
    if (spec.indentLeft === undefined && spec.firstLine === undefined) return;
    const ind = pPr.child('w:ind', i);
    if (spec.indentLeft !== undefined) {
        ind?.setAttribute('w:left', cmTwips(spec.indentLeft), i);
        ind?.removeAttribute('w:start', i);
    }
    if (spec.firstLine !== undefined) {
        ind?.setAttribute(spec.firstLine >= 0 ? 'w:firstLine' : 'w:hanging', cmTwips(Math.abs(spec.firstLine)), i);
        ind?.removeAttribute(spec.firstLine >= 0 ? 'w:hanging' : 'w:firstLine', i);
    }
}

export function writePara(pPr: ElementPatch | null, spec: ParaSpec, i: number): void {
    if (!pPr) return;
    if (spec.keepNext !== undefined) pPr.child('w:keepNext', i)?.setAttribute('w:val', spec.keepNext ? null : '0', i);
    if (spec.pageBreakBefore !== undefined) pPr.child('w:pageBreakBefore', i)?.setAttribute('w:val', spec.pageBreakBefore ? null : '0', i);
    writeSpacing(pPr, spec, i);
    writeIndent(pPr, spec, i);
    if (spec.align) pPr.child('w:jc', i)?.setAttribute('w:val', JC[spec.align] as string, i);
}

const toggleWord = (value: boolean | undefined, on: string): string => (value === undefined ? '' : value ? on : `not ${on}`);

function runWords(run: RunSpec): string {
    const color = run.color ? ('hex' in run.color ? `#${run.color.hex}` : run.color.scheme) : '';
    return [run.font ?? '', run.size !== undefined ? `${run.size}pt` : '', color, toggleWord(run.bold, 'bold'), toggleWord(run.italic, 'italic'),
        toggleWord(run.underline, 'underlined'), run.highlight ? `highlight ${run.highlight}` : ''].filter(Boolean).join(' ');
}

const PARA_WORDS: ReadonlyArray<[keyof ParaSpec, (v: never) => string]> = [
    ['before', (v: number) => `before ${v}pt`], ['after', (v: number) => `after ${v}pt`], ['line', (v: number) => `line ${v}`],
    ['align', (v: string) => v], ['indentLeft', (v: number) => `indent ${v}cm`], ['firstLine', (v: number) => `first line ${v}cm`],
    ['keepNext', (v: boolean) => (v ? 'keep with next' : 'not kept with next')], ['pageBreakBefore', (v: boolean) => (v ? 'page break before' : '')],
];

/** "Calibri 11pt bold accent1, after 8pt line 1.15 center" for a summary. */
export function specWords(run: RunSpec, para: ParaSpec): string {
    const p = PARA_WORDS.filter(([key]) => para[key] !== undefined).map(([key, word]) => word(para[key] as never)).filter(Boolean).join(' ');
    return [runWords(run), p].filter(Boolean).join(', ');
}
