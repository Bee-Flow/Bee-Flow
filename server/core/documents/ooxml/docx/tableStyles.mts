/**
 * Built-in Word table styles, written into styles.xml when a document lacks the one set_table_style
 * asks for. Word ships these definitions in its own gallery but a document only holds the ones it
 * uses, so a file from elsewhere often has none of them.
 *
 *   Table Grid                    thin borders on every cell
 *   Grid Table 1 Light            light grey grid, a bold header row with a heavier line under it
 *   Grid Table 4 [Accent 1..6]    grid in a tint of the colour, header row filled with it in white
 *                                 bold text, every other row tinted
 *
 *   builtinTableStyle(name, theme)   { id, name, xml(w) } or undefined; name by id or name, any case,
 *                                    spaces and dashes ignored ("Grid Table 4 - Accent 1")
 *   tableNormalXml(w)                the base style the others are based on
 */
import { escapeAttribute } from '../xmlSpans.mts';
import type { WordTheme } from './look.mts';

export interface BuiltinTableStyle { id: string; name: string; xml: (w: string) => string }

const key = (s: string): string => s.toLowerCase().split(' ').join('').split('-').join('').split('_').join('');

/** A colour lightened towards white: `share` of the colour kept (Word's themeTint as a fraction). */
function tint(hex: string, share: number): string {
    const out = [0, 2, 4].map((at) => {
        const c = parseInt(hex.slice(at, at + 2), 16);
        const v = Math.round(255 - (255 - (Number.isFinite(c) ? c : 0)) * share);
        return v.toString(16).padStart(2, '0');
    });
    return out.join('').toUpperCase();
}

function borders(w: string, tag: string, color: string, extra = '', sides = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']): string {
    return `<${w}${tag}>${sides.map((s) => `<${w}${s} ${w}val="single" ${w}sz="4" ${w}space="0" ${w}color="${color}"${extra}/>`).join('')}</${w}${tag}>`;
}

function style(w: string, id: string, name: string, priority: number, inner: string): string {
    return `<${w}style ${w}type="table" ${w}styleId="${escapeAttribute(id)}"><${w}name ${w}val="${escapeAttribute(name)}"/><${w}basedOn ${w}val="TableNormal"/>`
        + `<${w}uiPriority ${w}val="${priority}"/><${w}pPr><${w}spacing ${w}after="0" ${w}line="240" ${w}lineRule="auto"/></${w}pPr>${inner}</${w}style>`;
}

const bandSize = (w: string): string => `<${w}tblStyleRowBandSize ${w}val="1"/><${w}tblStyleColBandSize ${w}val="1"/>`;

function tableGrid(w: string): string {
    return style(w, 'TableGrid', 'Table Grid', 39, `<${w}tblPr>${borders(w, 'tblBorders', 'auto')}</${w}tblPr>`);
}

function gridTable1Light(w: string): string {
    const grid = borders(w, 'tblBorders', '999999', ` ${w}themeColor="text1" ${w}themeTint="66"`);
    const header = `<${w}tblStylePr ${w}type="firstRow"><${w}rPr><${w}b/><${w}bCs/></${w}rPr><${w}tcPr><${w}tcBorders><${w}bottom ${w}val="single" ${w}sz="12" ${w}space="0" ${w}color="666666" ${w}themeColor="text1" ${w}themeTint="99"/></${w}tcBorders></${w}tcPr></${w}tblStylePr>`;
    const firstColumn = `<${w}tblStylePr ${w}type="firstCol"><${w}rPr><${w}b/><${w}bCs/></${w}rPr></${w}tblStylePr>`;
    return style(w, 'GridTable1Light', 'Grid Table 1 Light', 46, `<${w}tblPr>${bandSize(w)}${grid}</${w}tblPr>${header}${firstColumn}`);
}

function gridTable4(w: string, accent: number | null, theme: WordTheme): string {
    const slot = accent ? `accent${accent}` : 'text1';
    const base = theme.colors[accent ? slot : 'dk1'] ?? (accent ? '4472C4' : '000000');
    const id = accent ? `GridTable4-Accent${accent}` : 'GridTable4';
    const name = accent ? `Grid Table 4 Accent ${accent}` : 'Grid Table 4';
    const grid = borders(w, 'tblBorders', tint(base, 0.6), ` ${w}themeColor="${slot}" ${w}themeTint="99"`);
    const fill = `${w}fill="${base}" ${w}themeFill="${slot}"`;
    const headerBorders = borders(w, 'tcBorders', base, ` ${w}themeColor="${slot}"`, ['top', 'left', 'bottom', 'right']);
    const header = `<${w}tblStylePr ${w}type="firstRow"><${w}rPr><${w}b/><${w}bCs/><${w}color ${w}val="FFFFFF" ${w}themeColor="background1"/></${w}rPr>`
        + `<${w}tcPr>${headerBorders}<${w}shd ${w}val="clear" ${w}color="auto" ${fill}/></${w}tcPr></${w}tblStylePr>`;
    const firstColumn = `<${w}tblStylePr ${w}type="firstCol"><${w}rPr><${w}b/><${w}bCs/></${w}rPr></${w}tblStylePr>`;
    const band = `<${w}tblStylePr ${w}type="band1Horz"><${w}tcPr><${w}shd ${w}val="clear" ${w}color="auto" ${w}fill="${tint(base, 0.2)}" ${w}themeFill="${slot}" ${w}themeFillTint="33"/></${w}tcPr></${w}tblStylePr>`;
    return style(w, id, name, 49, `<${w}tblPr>${bandSize(w)}${grid}</${w}tblPr>${header}${firstColumn}${band}`);
}

export function tableNormalXml(w: string): string {
    return `<${w}style ${w}type="table" ${w}default="1" ${w}styleId="TableNormal"><${w}name ${w}val="Normal Table"/><${w}uiPriority ${w}val="99"/><${w}semiHidden/><${w}unhideWhenUsed/>`
        + `<${w}tblPr><${w}tblInd ${w}w="0" ${w}type="dxa"/><${w}tblCellMar><${w}top ${w}w="0" ${w}type="dxa"/><${w}left ${w}w="108" ${w}type="dxa"/>`
        + `<${w}bottom ${w}w="0" ${w}type="dxa"/><${w}right ${w}w="108" ${w}type="dxa"/></${w}tblCellMar></${w}tblPr></${w}style>`;
}

/** The built-in table styles this module can write, by name. */
export function builtinTableStyleNames(): string[] {
    return ['Table Grid', 'Grid Table 1 Light', 'Grid Table 4', ...[1, 2, 3, 4, 5, 6].map((n) => `Grid Table 4 Accent ${n}`)];
}

export function builtinTableStyle(name: string, theme: WordTheme): BuiltinTableStyle | undefined {
    const k = key(name);
    if (k === 'tablegrid') return { id: 'TableGrid', name: 'Table Grid', xml: tableGrid };
    if (k === 'gridtable1light') return { id: 'GridTable1Light', name: 'Grid Table 1 Light', xml: gridTable1Light };
    if (k === 'gridtable4') return { id: 'GridTable4', name: 'Grid Table 4', xml: (w) => gridTable4(w, null, theme) };
    const prefix = 'gridtable4accent';
    const n = k.startsWith(prefix) ? Number(k.slice(prefix.length)) : 0;
    if (Number.isInteger(n) && n >= 1 && n <= 6) return { id: `GridTable4-Accent${n}`, name: `Grid Table 4 Accent ${n}`, xml: (w) => gridTable4(w, n, theme) };
    return undefined;
}

/** Two names for the same style ("Grid Table 4 - Accent 1" and "GridTable4-Accent1"). */
export function sameTableStyleName(a: string, b: string): boolean {
    return key(a) === key(b);
}
