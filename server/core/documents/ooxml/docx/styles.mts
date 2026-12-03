/**
 * The styles of a Word document (word/styles.xml) as far as the Word modules
 * need them: id, type, name, the style it is based on, the style that follows
 * it, and its outline level (which makes it a heading).
 */
import type { OoxmlPackage } from '../package.mts';
import type { XmlElement } from '../xmlSpans.mts';
import { W_NS, wAttr, wChild, wChildren } from './wordXml.mts';

export interface WordStyle {
    id: string;
    type: string;
    name: string;
    basedOn: string | undefined;
    next: string | undefined;
    /** 0-based outline level from the style's paragraph properties, when it has one. */
    outlineLevel: number | undefined;
}

export interface WordStyles {
    byId: Map<string, WordStyle>;
    /** The default paragraph style ("Normal"). */
    defaultParagraph: string | undefined;
}

function outlineOf(pPr: XmlElement | undefined): number | undefined {
    const lvl = wChild(pPr, 'outlineLvl');
    const n = lvl ? Number(wAttr(lvl, 'val')) : Number.NaN;
    return Number.isInteger(n) ? n : undefined;
}

function styleOf(el: XmlElement): WordStyle {
    const value = (local: string): string | undefined => {
        const child = wChild(el, local);
        return child ? wAttr(child, 'val') : undefined;
    };
    return {
        id: wAttr(el, 'styleId') ?? '',
        type: wAttr(el, 'type') ?? 'paragraph',
        name: value('name') ?? wAttr(el, 'styleId') ?? '',
        basedOn: value('basedOn'),
        next: value('next'),
        outlineLevel: outlineOf(wChild(el, 'pPr')),
    };
}

export function readStyles(pkg: OoxmlPackage, part: string | undefined): WordStyles {
    const byId = new Map<string, WordStyle>();
    let defaultParagraph: string | undefined;
    if (!part) return { byId, defaultParagraph };
    const root = pkg.readXml(part).root;
    if (root.uri !== W_NS) return { byId, defaultParagraph };
    for (const el of wChildren(root, 'style')) {
        const style = styleOf(el);
        if (!style.id) continue;
        byId.set(style.id, style);
        if (style.type === 'paragraph' && ['1', 'true', 'on'].includes(wAttr(el, 'default') ?? '')) defaultParagraph = style.id;
    }
    return { byId, defaultParagraph };
}

/** "heading 2" (any case) gives 2; anything else undefined. */
function levelFromName(name: string): number | undefined {
    const lower = name.toLowerCase();
    if (!lower.startsWith('heading ')) return undefined;
    const n = Number(lower.slice('heading '.length));
    return Number.isInteger(n) && n >= 1 && n <= 9 ? n : undefined;
}

/** The heading level (1-9) of a paragraph with this style and paragraph properties, or null for body text. */
export function headingLevel(styles: WordStyles, styleId: string | null, pPr: XmlElement | undefined): number | null {
    const direct = outlineOf(pPr);
    if (direct !== undefined) return direct >= 0 && direct <= 8 ? direct + 1 : null;
    const seen = new Set<string>();
    for (let id = styleId ?? styles.defaultParagraph; id && !seen.has(id); id = styles.byId.get(id)?.basedOn) {
        seen.add(id);
        const style = styles.byId.get(id);
        if (!style) break;
        if (style.outlineLevel !== undefined) return style.outlineLevel >= 0 && style.outlineLevel <= 8 ? style.outlineLevel + 1 : null;
        const named = levelFromName(style.name);
        if (named) return named;
    }
    return null;
}
