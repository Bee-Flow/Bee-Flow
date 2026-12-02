/**
 * Small WordprocessingML helpers shared by the Word modules: namespaces,
 * relationship types, attribute and child lookups in the w: namespace, and
 * the paragraphs of a story.
 */
import { W_NS } from '../runText.mts';
import { childElements, descendants, firstChild, getAttributeNS, type XmlElement } from '../xmlSpans.mts';

export { W_NS };
export const W14_NS = 'http://schemas.microsoft.com/office/word/2010/wordml';
export const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

const OD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

export const WORD_REL = Object.freeze({
    header: `${OD_REL}header`,
    footer: `${OD_REL}footer`,
    footnotes: `${OD_REL}footnotes`,
    endnotes: `${OD_REL}endnotes`,
    styles: `${OD_REL}styles`,
    settings: `${OD_REL}settings`,
    comments: `${OD_REL}comments`,
});

/** The value of a w: attribute. */
export function wAttr(el: XmlElement, local: string): string | undefined {
    return getAttributeNS(el, W_NS, local)?.value;
}

export function wChild(el: XmlElement | undefined, local: string): XmlElement | undefined {
    return el ? firstChild(el, local, W_NS) : undefined;
}

export function wChildren(el: XmlElement, local: string): XmlElement[] {
    return childElements(el, local, W_NS);
}

/** A toggle property (w:b, w:vanish, w:trackRevisions) that is present and not switched off. */
export function isOn(el: XmlElement | undefined): boolean {
    if (!el) return false;
    const val = wAttr(el, 'val');
    return val === undefined || !['false', '0', 'off'].includes(val);
}

/** True when `el` sits in the fallback branch of mc:AlternateContent (a copy for older readers). */
export function inFallback(el: XmlElement): boolean {
    for (let at = el.parent; at; at = at.parent) if (at.uri === MC_NS && at.local === 'Fallback') return true;
    return false;
}

/** The paragraphs of a story part in document order, the fallback copies left out. */
export function storyParagraphs(root: XmlElement): XmlElement[] {
    const out: XmlElement[] = [];
    for (const p of descendants(root, 'p', W_NS)) if (!inFallback(p)) out.push(p);
    return out;
}

/** The nearest ancestor with this w: local name. */
export function wAncestor(el: XmlElement, local: string): XmlElement | null {
    for (let at = el.parent; at; at = at.parent) if (at.uri === W_NS && at.local === local) return at;
    return null;
}

/** The qualified name of a w: element at `el` ("w:p", or "p" under a default namespace). */
export function wName(el: XmlElement, local: string): string {
    return el.prefix ? `${el.prefix}:${local}` : local;
}

/** True when `ancestor` holds `el` (at any depth). */
export function isInside(el: XmlElement, ancestor: XmlElement | undefined): boolean {
    if (!ancestor) return false;
    for (let at = el.parent; at; at = at.parent) if (at === ancestor) return true;
    return false;
}
