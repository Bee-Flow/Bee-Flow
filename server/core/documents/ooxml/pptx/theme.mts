/**
 * The theme of a presentation and what it decides: the colour scheme (dk1 ...
 * folHlink), the major and minor fonts, the master's colour map (tx1 -> dk1,
 * bg1 -> lt1 ...), colour references resolved to hex (with lumMod / lumOff),
 * theme font references (+mj-lt / +mn-lt) resolved to a face, and
 * themeCoverage: how much of the deck follows the theme at all. A deck whose
 * text and fills name their colours and fonts directly scores about 0, which
 * says a theme change would not show.
 */
import type { OoxmlPackage } from '../package.mts';
import { A_NS } from '../runText.mts';
import { attributeValue, childElements, firstChild } from '../xmlSpans.mts';
import { readColor, type ColorRef } from './shapeProps.mts';

export interface PptxTheme {
    name: string | undefined;
    /** Scheme slot -> RRGGBB. */
    colors: Record<string, string>;
    major: string | undefined;
    minor: string | undefined;
}

const EMPTY_THEME: PptxTheme = Object.freeze({ name: undefined, colors: {}, major: undefined, minor: undefined }) as PptxTheme;

const DEFAULT_CLR_MAP: Readonly<Record<string, string>> = Object.freeze({ bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' });

function fontOf(scheme: ReturnType<typeof firstChild>, which: 'majorFont' | 'minorFont'): string | undefined {
    const font = scheme ? firstChild(scheme, which, A_NS) : undefined;
    const latin = font ? firstChild(font, 'latin', A_NS) : undefined;
    return (latin && attributeValue(latin, 'typeface')) || undefined;
}

/** The theme in `part` (an empty theme when the part is missing). */
export function readTheme(pkg: OoxmlPackage, part: string | undefined): PptxTheme {
    if (!part || !pkg.hasPart(part)) return EMPTY_THEME;
    const root = pkg.readXml(part).root;
    const elements = firstChild(root, 'themeElements', A_NS);
    const scheme = elements ? firstChild(elements, 'clrScheme', A_NS) : undefined;
    const colors: Record<string, string> = {};
    for (const slot of scheme ? childElements(scheme) : []) {
        const color = readColor(slot);
        if (color?.hex) colors[slot.local] = color.hex;
    }
    const fonts = elements ? firstChild(elements, 'fontScheme', A_NS) : undefined;
    return { name: attributeValue(root, 'name') || undefined, colors, major: fontOf(fonts, 'majorFont'), minor: fontOf(fonts, 'minorFont') };
}

function hexToHsl(hex: string): [number, number, number] {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
}

function hue(p: number, q: number, t: number): number {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    return u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
}

function hslToHex(h: number, s: number, l: number): string {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channels = s === 0 ? [l, l, l] : [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
    return channels.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** A colour reference as #RRGGBB, through the colour map and the scheme; undefined when it cannot be told. */
export function resolveColor(color: ColorRef | undefined, theme: PptxTheme, clrMap: Record<string, string>): string | undefined {
    if (!color) return undefined;
    const slot = color.scheme ? (clrMap[color.scheme] ?? DEFAULT_CLR_MAP[color.scheme] ?? color.scheme) : undefined;
    const base = color.hex ?? (slot ? theme.colors[slot] : undefined);
    if (!base || base.length !== 6) return undefined;
    if (color.lumMod === undefined && color.lumOff === undefined) return `#${base}`;
    const [h, s, l] = hexToHsl(base);
    return `#${hslToHex(h, s, Math.min(1, Math.max(0, l * (color.lumMod ?? 1) + (color.lumOff ?? 0))))}`;
}

/** A typeface as shown: theme references (+mj-lt, +mn-lt ...) become the theme's font. */
export function resolveFace(face: string | undefined, theme: PptxTheme): { face: string | undefined; themed: boolean } {
    if (face === undefined) return { face: theme.minor, themed: true };
    if (face.startsWith('+mj')) return { face: theme.major ?? face, themed: true };
    if (face.startsWith('+mn')) return { face: theme.minor ?? face, themed: true };
    return { face, themed: false };
}

/** What one run or fill contributes to themeCoverage. */
export interface CoverageSample {
    /** 'run' counts its font and its colour; 'fill' counts its colour. */
    kind: 'run' | 'fill';
    fontThemed?: boolean;
    colorThemed: boolean;
}

export interface ThemeCoverage {
    /** Share (0..1) of runs whose font comes from the theme. */
    fonts: number;
    /** Share of runs and fills whose colour is a scheme colour. */
    colors: number;
    /** Both together. */
    all: number;
    samples: number;
}

const share = (hits: number, total: number): number => (total ? Math.round((hits / total) * 1000) / 1000 : 0);

/** themeCoverage over the runs and explicit fills of the slides (see ./deck.mts for what is sampled). */
export function themeCoverage(samples: readonly CoverageSample[]): ThemeCoverage {
    const runs = samples.filter((s) => s.kind === 'run');
    const fontHits = runs.filter((s) => s.fontThemed).length;
    const colorHits = samples.filter((s) => s.colorThemed).length;
    return {
        fonts: share(fontHits, runs.length), colors: share(colorHits, samples.length),
        all: share(fontHits + colorHits, runs.length + samples.length), samples: samples.length,
    };
}

/** The theme in one line: name, fonts and the main colours. */
export function themeLine(theme: PptxTheme): string {
    const fonts = theme.major || theme.minor ? ` fonts ${theme.major ?? '?'}/${theme.minor ?? '?'}` : '';
    const slots = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
    const colors = slots.filter((k) => theme.colors[k]).map((k) => `${k}#${theme.colors[k]}`).join(' ');
    return `theme${theme.name ? ` "${theme.name}"` : ''}${fonts}${colors ? `; ${colors}` : ''}`;
}
