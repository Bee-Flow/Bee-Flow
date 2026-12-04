/**
 * replace_text (./pdfText.mts) on the page: each changed text operator rewritten in the content stream, the page's
 * content written back as one stream, and the page read again and compared before anything is returned.
 */
import { PdfMetaError, type PdfDocument } from './pdfMeta.mts';
import { fail, fonts, isGlyph, lib, pageModel, type At, type Detail, type Item, type PageEdit, type PageObject, type PDFDict, type PDFFont, type Plan } from './pdfTextModel.mts';

const fmt = (n: number): string => {
    const s = n.toFixed(4).replace(/\.?0+$/, '');
    return s === '-0' ? '0' : s;
};

/** A TJ adjustment that moves the pen right by `adv` (text space), or nothing for no move. */
function kern(d: Detail, adv: number): string[] {
    return Math.abs(adv) < 1e-6 ? [] : [fmt((-adv * 1000) / (d.size * d.th))];
}

export interface Rewrite { bytes: Buffer; pieces: number; text: string }

/**
 * The operator's new bytes: its glyphs and adjustments outside the runs as they were, each run as its new text with
 * an adjustment that keeps the operator's advance; a run in a standard font switches to it and back.
 */
function rewriteOp(d: Detail, plans: Plan[], stdName: (p: Plan) => string): Rewrite {
    const chunks: Array<{ font: string | null; parts: string[] }> = [{ font: null, parts: [] }];
    let text = '';
    let k = 0;
    const sorted = [...plans].sort((a, b) => a.range[0] - b.range[0]);
    for (const plan of sorted) {
        for (; k < plan.range[0]; k += 1) text += push(chunks, d.items[k] as Item);
        const gap = plan.x1 - plan.x0 - plan.written.width;
        const parts = [...kern(d, plan.edge === 'right' ? gap : 0), plan.written.hex, ...kern(d, plan.edge === 'left' ? gap : 0)];
        if (plan.written.std) chunks.push({ font: stdName(plan), parts }, { font: null, parts: [] });
        else (chunks[chunks.length - 1] as { parts: string[] }).parts.push(...parts);
        text += plan.text;
        k = plan.range[1] + 1;
    }
    for (; k < d.items.length; k += 1) text += push(chunks, d.items[k] as Item);
    const used = chunks.filter((c) => c.parts.length);
    const size = fmt(d.size);
    const body = used.map((c) => (c.font ? `/${c.font} ${size} Tf [${c.parts.join(' ')}] TJ /${d.fontName} ${size} Tf` : `[${c.parts.join(' ')}] TJ`));
    const lead = d.op === "'" ? ['T*'] : d.op === '"' ? [`${fmt(d.operands[0] as number)} Tw ${fmt(d.operands[1] as number)} Tc T*`] : [];
    return { bytes: Buffer.from(` ${[...lead, ...body].join(' ')} `, 'latin1'), pieces: used.length, text };
}

function push(chunks: Array<{ parts: string[] }>, item: Item): string {
    const parts = (chunks[chunks.length - 1] as { parts: string[] }).parts;
    if (!isGlyph(item)) {
        parts.push(fmt(item.kern));
        return '';
    }
    parts.push(`<${item.bytes.toString('hex')}>`);
    return item.text;
}

/** The name the page's font resources give a standard font, added once per call. */
function fontNamer(resources: PDFDict, context: import('pdf-lib').PDFContext): (p: Plan) => string {
    const { PDFName, PDFDict: Dict } = lib();
    let dict = context.lookup(resources.get(PDFName.of('Font')));
    if (!(dict instanceof Dict)) {
        dict = context.obj({});
        resources.set(PDFName.of('Font'), dict);
    }
    const fontsDict = dict as PDFDict;
    const names = new Map<PDFFont, string>();
    return (p) => {
        const std = p.written.std as PDFFont;
        let name = names.get(std);
        if (name) return name;
        for (let n = 1; !name; n += 1) if (!fontsDict.has(PDFName.of(`BfStd${n}`))) name = `BfStd${n}`;
        fontsDict.set(PDFName.of(name), std.ref);
        names.set(std, name);
        return name;
    };
}

/** Every content stream of the page decodes (else writing the page back would lose one). */
function allContentReadable(doc: PdfDocument, pageNode: PDFDict): boolean {
    const { PDFName, PDFArray } = lib();
    const contents = doc.context.lookup(pageNode.get(PDFName.of('Contents')));
    const list = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    return list.every((item) => fonts().streamBytes(doc.context.lookup(item)) !== null);
}


/** Write the page's new content; what each rewritten operator became, for the check. */
export function writePage(doc: PdfDocument, edit: PageEdit, at: At): Map<PageObject, Rewrite> {
    const { PDFName } = lib();
    const node = (doc.getPage(edit.page - 1)).node;
    if (edit.model.malformed || !allContentReadable(doc, node) || !edit.model.resources) fail(at, `page ${edit.page}'s drawing instructions cannot be read completely, so nothing is changed in place; make the page again (replace_pages).`);
    const namer = fontNamer(edit.model.resources, doc.context);
    const byObj = new Map<PageObject, Plan[]>();
    for (const p of edit.plans) byObj.set(p.hit.obj, [...(byObj.get(p.hit.obj) ?? []), p]);
    const out = new Map<PageObject, Rewrite>();
    for (const [obj, plans] of byObj) out.set(obj, rewriteOp(obj.detail as Detail, plans, namer));
    const src = edit.model.contentBytes;
    const parts: Buffer[] = [];
    let pos = 0;
    for (const obj of [...out.keys()].sort((a, b) => a.start - b.start)) {
        parts.push(src.subarray(pos, obj.start), (out.get(obj) as Rewrite).bytes);
        pos = obj.end;
    }
    parts.push(src.subarray(pos));
    node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(Buffer.concat(parts))));
    return out;
}

const sameBox = (a: number[], b: number[]): boolean => a.every((v, k) => Math.abs(v - (b[k] as number)) < 0.01);

/** The page read again: every object not rewritten is where it was, and the rewritten ones say the new text. */
export function checkPage(doc: PdfDocument, edit: PageEdit, rewrites: Map<PageObject, Rewrite>, at: At): void {
    const again = pageModel().analyzePage(doc.context, doc.getPage(edit.page - 1).node, new Map(), { detail: true });
    const after = again.objects;
    let j = 0;
    let ok = !again.malformed;
    for (const obj of edit.model.objects) {
        const rw = rewrites.get(obj);
        if (rw) {
            const text = after.slice(j, j + rw.pieces).map((o) => o.text ?? '').join('');
            ok &&= text === rw.text;
            j += rw.pieces;
            continue;
        }
        const o = after[j];
        ok &&= Boolean(o && o.kind === obj.kind && sameBox(o.bbox, obj.bbox) && (o.text ?? '') === (obj.text ?? ''));
        j += 1;
    }
    if (!ok || j !== after.length) throw new PdfMetaError('invalid_argument', `Operation ${at.i} (replace_text): page ${edit.page} did not read back as expected after the change, so nothing was changed; make the page again (replace_pages).`);
}
