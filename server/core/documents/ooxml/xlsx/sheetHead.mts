/**
 * The parts of a worksheet outside its rows (sheetViews, cols, mergeCells, conditional
 * formats, drawing, ...), read without walking the rows: the text between <sheetData> and
 * </sheetData> is cut out by a plain string search and the rest is parsed. Operations that only
 * write there (freeze_panes, add_conditional_format, insert_picture, column widths) then cost
 * nothing per row, even on a sheet of a hundred thousand rows.
 *
 *   const head = sheetHead(text, part)
 *   head.root / head.sheetData / head.source      a tree of the cut text, spans into head.source
 *   head.toFull(splices)                         splices made against head.source, moved to the
 *                                                full text (refuses one that crosses the cut)
 *   head.asScan()                                the fields of a SheetScan the column writers read
 */
import type { SheetScan } from './sheetScan.mts';
import { firstChild, parseXml, type Splice, type XmlElement } from '../xmlSpans.mts';

export interface SheetHead {
    source: string;
    root: XmlElement;
    sheetData: XmlElement | undefined;
    toFull(splices: readonly Splice[]): Splice[];
    asScan(): SheetScan;
}

function isNameChar(ch: string | undefined): boolean {
    return ch !== undefined && ch !== ' ' && ch !== '<' && ch !== '>' && ch !== '/' && ch !== '\t' && ch !== '\n' && ch !== '\r';
}

/** [start of the rows, end of the rows] of <sheetData>, or null when it is empty or self-closing. */
function rowsSpan(text: string): [number, number] | null {
    for (let at = text.indexOf('sheetData'); at >= 0; at = text.indexOf('sheetData', at + 9)) {
        const lt = text.lastIndexOf('<', at);
        const prefix = text.slice(lt + 1, at);
        if (lt < 0 || (prefix && (!prefix.endsWith(':') || [...prefix.slice(0, -1)].some((ch) => !isNameChar(ch))))) continue;
        if (isNameChar(text[at + 9])) continue;
        const gt = text.indexOf('>', at);
        if (gt < 0 || text[gt - 1] === '/') return null;
        const close = text.lastIndexOf(`</${prefix}sheetData>`);
        return close > gt ? [gt + 1, close] : null;
    }
    return null;
}

export function sheetHead(text: string, partName?: string): SheetHead {
    const span = rowsSpan(text);
    const [cut, end] = span ?? [text.length, text.length];
    const source = span ? text.slice(0, cut) + text.slice(end) : text;
    const delta = end - cut;
    const doc = parseXml(source, { partName });
    const sheetData = firstChild(doc.root, 'sheetData');
    return {
        source,
        root: doc.root,
        sheetData,
        toFull: (splices) => splices.map((s) => {
            if (s.start < cut && s.end > cut) throw new Error('a splice of the sheet head crosses its rows');
            return s.start >= cut && delta ? { ...s, start: s.start + delta, end: s.end + delta } : s;
        }),
        asScan: () => ({ source, root: doc.root, sheetData: sheetData ?? doc.root } as unknown as SheetScan),
    };
}
