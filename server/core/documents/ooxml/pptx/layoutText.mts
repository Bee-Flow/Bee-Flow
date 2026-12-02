/**
 * The compact text lines a model reads about slides and shapes, shared by the
 * layout view (./layoutView.mts) and the selection block (./selection.mts):
 *
 *   s2/2 title "1971: De microprocessor" box 3.8,6.7,75,13.3 f1 fit=shrink
 *   fonts: f1 Arial 28 bold #1F2937 left · f2 Calibri* 18* #000000* left
 *
 * Boxes are x,y,w,h in percent of the slide, rounded to 0.1. Fonts are keyed
 * per result; "*" marks a value the shape inherits from its layout, master or
 * theme. Defaults and empty values are left out.
 */
import type { DeckShape, Frac } from './deck.mts';
import type { TextLook } from './textStyle.mts';

export type Field = 'text' | 'box' | 'format' | 'notes';
export const ALL_FIELDS: readonly Field[] = ['text', 'box', 'format', 'notes'];
export const DEFAULT_FIELDS: readonly Field[] = ['box', 'format'];

/** Text shown when the text field is not asked for. */
export const SHORT_TEXT = 80;
/** Text shown when it is. */
export const LONG_TEXT = 2000;

/** A fraction as a percent rounded to 0.1, without a trailing ".0". */
export function pct(v: number): string {
    const n = Math.round(v * 1000) / 10;
    return String(Object.is(n, -0) ? 0 : n);
}

export function boxText(box: Frac): string {
    return box.map(pct).join(',');
}

/** A box in whole percent (consistency facts). */
export function roundBox(box: Frac): string {
    return box.map((v) => Math.round(v * 100)).join(',');
}

/** "s1-s3,s5" for [1, 2, 3, 5]. */
export function slideList(numbers: readonly number[]): string {
    const sorted = [...new Set(numbers)].sort((a, b) => a - b);
    const parts: string[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
        let j = i;
        while (j + 1 < sorted.length && sorted[j + 1] === (sorted[j] as number) + 1) j += 1;
        parts.push(j > i ? `s${sorted[i]}-s${sorted[j]}` : `s${sorted[i]}`);
        i = j;
    }
    return parts.join(',');
}

export function clipText(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const ALIGN: Readonly<Record<string, string>> = Object.freeze({ l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'distributed' });

/** Font keys of one result: f1, f2 ... in order of first use. */
export class FontLegend {
    private keys = new Map<string, string>();

    key(look: TextLook): string {
        const star = (prop: TextLook['inherited'][number]): string => (look.inherited.includes(prop) ? '*' : '');
        const align = ALIGN[look.align] ?? look.align;
        const parts = [
            look.face ? `${look.face}${star('face')}` : '',
            look.size !== undefined ? `${look.size}${star('size')}` : '',
            look.bold ? `bold${star('bold')}` : '',
            look.color ? `${look.color}${star('color')}` : '',
            `${align}${look.align === 'l' ? '' : star('align')}`,
        ];
        const text = parts.filter(Boolean).join(' ');
        const known = this.keys.get(text);
        if (known) return known;
        const key = `f${this.keys.size + 1}`;
        this.keys.set(text, key);
        return key;
    }

    get size(): number {
        return this.keys.size;
    }

    /** "fonts: f1 Arial 28 bold #1F2937 left · f2 ..." ('' when no font was used). */
    line(): string {
        if (!this.keys.size) return '';
        const starred = [...this.keys.keys()].some((k) => k.includes('*'));
        return `fonts: ${[...this.keys].map(([text, key]) => `${key} ${text}`).join(' · ')}${starred ? ' (* inherited)' : ''}`;
    }
}

function boxPart(s: DeckShape): string {
    if (!s.box) return 'box ?';
    const extras = [s.rot ? `rot=${s.rot}` : '', s.flipH ? 'flipH' : '', s.flipV ? 'flipV' : '', s.from ? `inh=${s.from}` : '', s.group ? `grp=${s.group}` : ''];
    return [`box ${boxText(s.box)}`, ...extras].filter(Boolean).join(' ');
}

function formatPart(s: DeckShape, fonts: FontLegend): string {
    const pic = s.picture;
    return [
        s.look ? fonts.key(s.look) : '',
        s.autofit ? `fit=${s.autofit}` : '',
        s.look?.bullet ? `bul=${s.look.bullet}` : '',
        s.look?.maxLevel ? `lvl=0-${s.look.maxLevel}` : '',
        s.fill ? `fill=${s.fill}` : '',
        s.line ? `line=${s.line.split(' ').join('/')}` : '',
        pic?.crop ? `crop=${pic.crop.map(pct).join(',')}` : '',
        pic?.media ? `img=${pic.media.slice(pic.media.lastIndexOf('/') + 1)}` : '',
    ].filter(Boolean).join(' ');
}

/** One shape as a line, with the asked field sets. */
export function shapeLine(s: DeckShape, fields: readonly Field[], fonts: FontLegend): string {
    const parts = [s.ref, s.role];
    if (s.kind === 'text' || s.kind === 'table' || s.text) {
        const text = s.text ? clipText(s.text, fields.includes('text') ? LONG_TEXT : SHORT_TEXT) : '';
        parts.push(text || s.kind !== 'text' ? JSON.stringify(text) : '(empty)');
    }
    if (s.kind !== 'text' && s.role !== s.kind) parts.push(s.kind);
    if (fields.includes('box')) parts.push(boxPart(s));
    if (fields.includes('format')) parts.push(formatPart(s, fonts));
    return parts.filter(Boolean).join(' ');
}

/** "ref role x,y,w,h" for a neighbour. */
export function nearEntry(s: DeckShape): string {
    return `${s.ref} ${s.role}${s.box ? ` ${roundBox(s.box)}` : ''}`;
}

/** Whether a shape is worth listing at all (an empty placeholder draws nothing on the slide). */
export function isShown(s: DeckShape): boolean {
    return !(s.kind === 'text' && s.placeholder && !s.text.trim());
}

/** Slide size as "33.9×19.1 cm 16:9". */
export function sizeText(size: { cx: number; cy: number }): string {
    const cm = (emu: number): string => String(Math.round(emu / 36000) / 10);
    const ratio = size.cx / size.cy;
    const named = [[16 / 9, '16:9'], [4 / 3, '4:3'], [16 / 10, '16:10']].find(([r]) => Math.abs((r as number) - ratio) < 0.01);
    return `${cm(size.cx)}×${cm(size.cy)} cm ${named ? named[1] : ratio.toFixed(2)}`;
}
