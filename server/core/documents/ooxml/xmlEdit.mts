/**
 * Splices: changes to spans of an XML part's original text. Every offset refers to
 * the text as it was parsed, so several splices made from one parse apply together
 * and everything outside them stays byte-identical.
 *
 *   replaceSpan(span, text) / insertAt(offset, text) / deleteSpan(span)   the three primitives
 *   applySplices(source, splices)    applied as one change; overlapping splices are refused
 *                                    (OfficeFileError 'invalid_splice'). Insertions at the same
 *                                    offset keep their listed order; an insertion at the start or
 *                                    end of a replaced span goes before or after it.
 *
 * Element-level builders (each returns one Splice; the XML text they take is written as given,
 * plain text is escaped):
 *   setAttribute(source, el, name, value)    the value replaced, or ` name="value"` added
 *   removeAttribute(el, name)                the attribute and the space before it (null when absent)
 *   setText(source, el, text)                the whole content replaced by escaped text
 *   replaceInner(source, el, xml)            the whole content replaced by markup
 *   insertChild(source, el, xml, 'start' | 'end')
 *   insertBefore(node, xml) / insertAfter(node, xml) / replaceNode(node, xml) / removeNode(node)
 * A self-closing element (<a/>) that gets content is written out as <a>...</a>.
 */
import { officeError } from './errors.mts';
import { escapeAttribute, escapeText } from './xmlEscape.mts';
import type { Span, XmlElement, XmlNode } from './xmlSpans.mts';

export interface Splice {
    start: number;
    end: number;
    text: string;
}

export function replaceSpan(span: Span, text: string): Splice {
    return { start: span.start, end: span.end, text };
}

export function insertAt(offset: number, text: string): Splice {
    return { start: offset, end: offset, text };
}

export function deleteSpan(span: Span): Splice {
    return { start: span.start, end: span.end, text: '' };
}

function checkBounds(splice: Splice, length: number): void {
    const { start, end } = splice;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > length || typeof splice.text !== 'string') {
        throw officeError('invalid_splice', `[${start}, ${end}) in text of length ${length}`);
    }
}

/** The text with every splice applied; offsets refer to `source`. */
export function applySplices(source: string, splices: readonly Splice[]): string {
    if (!splices.length) return source;
    const ordered = splices
        .map((splice, index) => ({ splice, index }))
        .sort((a, b) => a.splice.start - b.splice.start || a.splice.end - b.splice.end || a.index - b.index);
    let out = '';
    let at = 0;
    for (const { splice } of ordered) {
        checkBounds(splice, source.length);
        if (splice.start < at) throw officeError('invalid_splice', `overlap at ${splice.start}`);
        out += source.slice(at, splice.start) + splice.text;
        at = splice.end;
    }
    return out + source.slice(at);
}

/** Offset of the "/" of a self-closing start tag ("<a x='1'/>"). */
function slashOf(el: XmlElement): number {
    return el.openTag.end - 2;
}

function closeTagText(el: XmlElement): string {
    return `</${el.name}>`;
}

/** The element's value of `name` set to `value` (escaped), keeping the quote style of an existing value. */
export function setAttribute(source: string, el: XmlElement, name: string, value: string): Splice {
    const existing = el.attributes.find((a) => a.name === name);
    if (existing) return replaceSpan(existing.valueSpan, escapeAttribute(value));
    const at = el.selfClosing ? slashOf(el) : el.openTag.end - 1;
    const before = source[at - 1];
    const space = before === ' ' || before === '\t' || before === '\n' || before === '\r' ? '' : ' ';
    return insertAt(at, `${space}${name}="${escapeAttribute(value)}"`);
}

/** The attribute removed with the whitespace before it; null when the element has none of that name. */
export function removeAttribute(el: XmlElement, name: string): Splice | null {
    const index = el.attributes.findIndex((a) => a.name === name);
    if (index < 0) return null;
    const attribute = el.attributes[index] as XmlElement['attributes'][number];
    const previous = index > 0 ? (el.attributes[index - 1] as XmlElement['attributes'][number]).span.end : el.openTag.start + 1 + el.name.length;
    return deleteSpan({ start: previous, end: attribute.span.end });
}

/** The whole content of `el` replaced by `xml` (markup, written as given). */
export function replaceInner(_source: string, el: XmlElement, xml: string): Splice {
    if (el.selfClosing) return replaceSpan({ start: slashOf(el), end: el.openTag.end }, `>${xml}${closeTagText(el)}`);
    return replaceSpan(el.inner, xml);
}

/** The whole content of `el` replaced by plain text (escaped). */
export function setText(source: string, el: XmlElement, text: string): Splice {
    return replaceInner(source, el, escapeText(text));
}

/** `xml` added as the first or last content of `el`. */
export function insertChild(source: string, el: XmlElement, xml: string, where: 'start' | 'end' = 'end'): Splice {
    if (el.selfClosing) return replaceInner(source, el, xml);
    return insertAt(where === 'start' ? el.inner.start : el.inner.end, xml);
}

export function insertBefore(node: XmlNode, xml: string): Splice {
    return insertAt(node.span.start, xml);
}

export function insertAfter(node: XmlNode, xml: string): Splice {
    return insertAt(node.span.end, xml);
}

export function replaceNode(node: XmlNode, xml: string): Splice {
    return replaceSpan(node.span, xml);
}

export function removeNode(node: XmlNode): Splice {
    return deleteSpan(node.span);
}
