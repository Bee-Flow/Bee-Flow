/**
 * The whole text of a shape set paragraph by paragraph (set_shape_text, and the
 * notes text of set_notes). Paragraph k keeps the paragraph properties of the
 * shape's paragraph k, the properties of its first run and its end-of-paragraph
 * properties; a paragraph added past the existing ones takes those of the last
 * one, so it looks like the shape's other text; surplus paragraphs are removed.
 * A paragraph whose text does not change is left byte for byte. A shape whose
 * text holds a field (a slide number, a date) or an equation is refused.
 */
import { A_NS, drawingRuns, prefixOf, type ParagraphText } from '../runText.mts';
import {
    childElements, firstChild, insertAt, prefixFor, removeNode, replaceNode, sliceOf, type Splice, type XmlElement,
} from '../xmlSpans.mts';
import { P_NS, type PptxShape } from './model.mts';

const PLAIN = new Set(['pPr', 'r', 'br', 'endParaRPr']);

/** The source of a DrawingML properties element under another local name (a:endParaRPr as a:rPr). */
function renamed(source: string, el: XmlElement, local: string): string {
    const name = `${prefixOf(el)}${local}`;
    const open = `<${name}${sliceOf(source, { start: el.openTag.start + 1 + el.name.length, end: el.openTag.end })}`;
    return el.selfClosing ? open : `${open}${sliceOf(source, el.inner)}</${name}>`;
}

/** The run properties a paragraph's text takes: its first run's, else its end-of-paragraph ones. */
function runPropsOf(p: XmlElement): { el: XmlElement; end: boolean } | undefined {
    const run = firstChild(p, 'r', A_NS) ?? firstChild(p, 'br', A_NS);
    const rPr = run ? firstChild(run, 'rPr', A_NS) : undefined;
    if (rPr) return { el: rPr, end: false };
    const end = firstChild(p, 'endParaRPr', A_NS);
    return end ? { el: end, end: true } : undefined;
}

/** A paragraph with `text`, in the style of `template` (an existing a:p). */
export function paragraphLike(source: string, template: XmlElement, text: string): string {
    const a = prefixOf(template);
    const pPr = firstChild(template, 'pPr', A_NS);
    const props = runPropsOf(template);
    const rPr = !props ? '' : props.end ? renamed(source, props.el, 'rPr') : sliceOf(source, props.el.span);
    const end = firstChild(template, 'endParaRPr', A_NS);
    const endXml = end ? sliceOf(source, end.span) : !text && props ? renamed(source, props.el, 'endParaRPr') : '';
    return `<${a}p>${pPr ? sliceOf(source, pPr.span) : ''}${drawingRuns(a, rPr, text)}${endXml}</${a}p>`;
}

/** Why the text of these paragraphs cannot be set as a whole, or null. */
export function textBlocker(paragraphs: readonly ParagraphText[]): string | null {
    for (const pt of paragraphs) {
        for (const child of pt.paragraph.children) {
            if (child.kind !== 'element') continue;
            if (child.uri === A_NS && child.local === 'fld') return 'holds a field (such as the slide number or a date)';
            if (!(child.uri === A_NS && PLAIN.has(child.local))) return 'holds an equation or other object';
        }
    }
    return null;
}

/** Splices that give a text body exactly these paragraphs. */
export function paragraphSplices(source: string, txBody: XmlElement, texts: readonly string[], current: readonly ParagraphText[]): Splice[] {
    const wanted = texts.length ? texts : [''];
    const ps = childElements(txBody, 'p', A_NS);
    const last = ps[ps.length - 1];
    const splices: Splice[] = [];
    wanted.forEach((text, k) => {
        const p = ps[k];
        if (p && current[k]?.text === text) return;
        if (p) splices.push(replaceNode(p, paragraphLike(source, p, text)));
        else if (last) splices.push(insertAt(last.span.end, paragraphLike(source, last, text)));
    });
    for (const p of ps.slice(wanted.length)) splices.push(removeNode(p));
    if (!last) {
        const a = prefixFor(txBody, A_NS);
        const prefix = a ? `${a}:` : '';
        splices.push(insertAt(txBody.inner.end, wanted.map((t) => `<${prefix}p>${drawingRuns(prefix, '', t)}</${prefix}p>`).join('')));
    }
    return splices;
}

/** A text body for a shape that has none, placed where the schema wants it (before p:extLst). */
export function newTextBody(source: string, shape: PptxShape, texts: readonly string[]): Splice {
    const pp = prefixFor(shape.el, P_NS);
    const ap = prefixFor(shape.el, A_NS);
    const p = pp ? `${pp}:` : '';
    const a = ap ? `${ap}:` : '';
    const paragraphs = (texts.length ? texts : ['']).map((t) => `<${a}p>${drawingRuns(a, '', t)}</${a}p>`).join('');
    const xml = `<${p}txBody><${a}bodyPr/><${a}lstStyle/>${paragraphs}</${p}txBody>`;
    const extLst = firstChild(shape.el, 'extLst', P_NS);
    return insertAt(extLst ? extLst.span.start : shape.el.inner.end, xml);
}

/** Total length of a shape's text after these paragraphs replace it. */
export function textLength(texts: readonly string[]): number {
    return texts.reduce((n, t) => n + t.length, 0);
}
