/**
 * The 'docx.inspect' worker job: what a Word document holds, so an edit can
 * name what it changes. Nothing is changed.
 *
 *   args { view?: 'overview' | 'outline' | 'styles', cursor?: string, from?: string, refs?: string[], fields?: string[] }
 *   overview  headings, tables (size and first row), headers and footers per
 *             section with their paragraph ids, fields, table of contents,
 *             comments, tracked changes, content controls, notes, paragraph
 *             styles, track changes on or off
 *   outline   the body in order: paragraphs (id, style, heading level, text) and
 *             tables (cell text), one page at a time; `from` starts the page at a
 *             paragraph id, `cursor` continues where the last page stopped
 *   styles    compact text: styles in use, page setup, direct formatting (./stylesView.mts)
 *
 * Pages are capped by OFFICE_INSPECT_MAX_ROWS and OFFICE_INSPECT_MAX_CHARS.
 */
import type { OoxmlPackage } from '../package.mts';
import { childElements, descendants, type XmlElement } from '../xmlSpans.mts';
import { openDocx, type DocxModel, type DocxParagraph } from './model.mts';
import { clip, cursorIndex, inspectCaps, takePage, type PageCaps } from './paging.mts';
import { headingLevel } from './styles.mts';
import { stylesView } from './stylesView.mts';
import { columnCount, rowCells, tableRows } from './tableGrid.mts';
import { W_NS, wAttr, wChild } from './wordXml.mts';

export interface DocxParagraphBlock {
    type: 'paragraph';
    id: string;
    style: string | null;
    level?: number;
    text: string;
    /** The whole text is the result of a field (a table of contents line): it cannot be edited. */
    field?: true;
}

export interface DocxTableBlock {
    type: 'table';
    /** 1-based, in document order (the `table` of set_table_cell and add_table_row). */
    index: number;
    rows: number;
    columns: number;
    cells: string[][];
    /** Present when not every row fits on the page. */
    rowsShown?: number;
}

export type DocxBlock = DocxParagraphBlock | DocxTableBlock;

const TEXT_CAP = 2000;
const CHANGE_FORMATTING = ['rPrChange', 'pPrChange', 'sectPrChange', 'tblPrChange', 'trPrChange', 'tcPrChange'];

function paragraphBlock(model: DocxModel, p: DocxParagraph): DocxParagraphBlock {
    const level = headingLevel(model.styles, p.styleId, wChild(p.el, 'pPr'));
    const style = p.styleId ?? model.styles.defaultParagraph ?? null;
    const block: DocxParagraphBlock = { type: 'paragraph', id: p.id, style, text: clip(p.pt.text, TEXT_CAP) };
    if (level) block.level = level;
    if (p.pt.pieces.length && p.pt.pieces.every((piece) => piece.locked === 'field')) block.field = true;
    return block;
}

function cellText(model: DocxModel, tc: XmlElement): string {
    const lines: string[] = [];
    for (const p of descendants(tc, 'p', W_NS)) {
        const found = model.byElement.get(p);
        if (found) lines.push(found.pt.text);
    }
    return lines.join('\n');
}

function tableBlock(model: DocxModel, tbl: XmlElement, caps: PageCaps): DocxTableBlock {
    const rows = tableRows(tbl);
    const block: DocxTableBlock = { type: 'table', index: model.tables.indexOf(tbl) + 1, rows: rows.length, columns: columnCount(tbl), cells: [] };
    let chars = 0;
    for (const tr of rows) {
        const row = rowCells(tr).map((c) => clip(cellText(model, c.tc), TEXT_CAP));
        chars += JSON.stringify(row).length;
        const full = (caps.maxItems > 0 && block.cells.length >= caps.maxItems) || (caps.maxChars > 0 && chars > caps.maxChars / 2);
        if (full && block.cells.length) break;
        block.cells.push(row);
    }
    if (block.cells.length < rows.length) block.rowsShown = block.cells.length;
    return block;
}

function bodyBlocks(model: DocxModel, container: XmlElement, caps: PageCaps, out: DocxBlock[]): DocxBlock[] {
    for (const el of childElements(container, undefined, W_NS)) {
        if (el.local === 'p') {
            const p = model.byElement.get(el);
            if (p) out.push(paragraphBlock(model, p));
        } else if (el.local === 'tbl') {
            out.push(tableBlock(model, el, caps));
        } else if (el.local === 'sdt' || el.local === 'customXml') {
            const content = el.local === 'sdt' ? wChild(el, 'sdtContent') : el;
            if (content) bodyBlocks(model, content, caps, out);
        }
    }
    return out;
}

function count(model: DocxModel, locals: string[]): number {
    let n = 0;
    for (const story of model.stories) for (const el of descendants(story.doc.root, undefined, W_NS)) if (locals.includes(el.local)) n += 1;
    return n;
}

function notesCount(model: DocxModel, kind: 'footnotes' | 'endnotes'): number {
    const local = kind === 'footnotes' ? 'footnote' : 'endnote';
    let n = 0;
    for (const story of model.stories.filter((s) => s.kind === kind)) {
        for (const note of childElements(story.doc.root, local, W_NS)) if (!wAttr(note, 'type')) n += 1;
    }
    return n;
}

function fieldCounts(model: DocxModel): Record<string, number> {
    const out: Record<string, number> = {};
    for (const story of model.stories) for (const type of story.fieldTypes) if (type) out[type] = (out[type] ?? 0) + 1;
    return out;
}

function storyParagraphs(model: DocxModel, name: string): Array<{ id: string; text: string }> {
    const story = model.stories.find((s) => s.name === name);
    return (story?.paragraphs ?? []).map((p) => ({ id: p.id, text: clip(p.pt.text, TEXT_CAP) }));
}

function commentCount(model: DocxModel): number {
    return model.commentsPart ? childElements(model.pkg.readXml(model.commentsPart).root, 'comment', W_NS).length : 0;
}

function contentControls(model: DocxModel): Array<{ alias?: string; tag?: string }> {
    const out: Array<{ alias?: string; tag?: string }> = [];
    for (const sdt of descendants(model.body.doc.root, 'sdt', W_NS)) {
        const sdtPr = wChild(sdt, 'sdtPr');
        const alias = wChild(sdtPr, 'alias');
        const tag = wChild(sdtPr, 'tag');
        out.push({ ...(alias ? { alias: wAttr(alias, 'val') } : {}), ...(tag ? { tag: wAttr(tag, 'val') } : {}) });
    }
    return out;
}

function overview(model: DocxModel, caps: PageCaps): Record<string, unknown> {
    const headings = model.body.paragraphs
        .map((p) => paragraphBlock(model, p))
        .filter((b) => b.level !== undefined && !b.field)
        .map((b) => ({ id: b.id, level: b.level, text: clip(b.text, 200) }));
    const shown = takePage(headings, 0, { maxItems: caps.maxItems, maxChars: caps.maxChars / 2 });
    const fields = fieldCounts(model);
    const controls = contentControls(model);
    return {
        view: 'overview',
        format: model.pkg.format.format,
        packageHash: model.pkg.sourceHash,
        trackRevisions: model.trackRevisions,
        paragraphs: model.body.paragraphs.length,
        headings: shown.items,
        ...(shown.nextCursor ? { headingsShown: shown.items.length } : {}),
        tables: model.tables.map((tbl, i) => ({ index: i + 1, rows: tableRows(tbl).length, columns: columnCount(tbl), firstRow: tableBlock(model, tbl, { maxItems: 1, maxChars: 0 }).cells[0] ?? [] })),
        sections: model.sections.map((s) => ({
            number: s.number,
            headers: s.headers.map((h) => ({ type: h.type, story: h.story, paragraphs: storyParagraphs(model, h.story) })),
            footers: s.footers.map((f) => ({ type: f.type, story: f.story, paragraphs: storyParagraphs(model, f.story) })),
        })),
        fields,
        tableOfContents: Boolean(fields.TOC),
        comments: commentCount(model),
        trackedChanges: { insertions: count(model, ['ins', 'moveTo']), deletions: count(model, ['del', 'moveFrom']), formatting: count(model, CHANGE_FORMATTING) },
        contentControls: { count: controls.length, items: controls.slice(0, 20) },
        footnotes: notesCount(model, 'footnotes'),
        endnotes: notesCount(model, 'endnotes'),
        paragraphStyles: [...model.styles.byId.values()].filter((s) => s.type === 'paragraph').slice(0, 60).map((s) => ({ id: s.id, name: s.name })),
    };
}

function outline(model: DocxModel, args: { cursor?: unknown; from?: unknown }, caps: PageCaps): Record<string, unknown> {
    const blocks = bodyBlocks(model, wChild(model.body.doc.root, 'body') ?? model.body.doc.root, caps, []);
    let start = cursorIndex(args.cursor);
    if (typeof args.from === 'string' && args.from) {
        const at = blocks.findIndex((b) => b.type === 'paragraph' && b.id === (model.paragraphs.get(args.from as string)?.id ?? args.from));
        if (at >= 0) start = at;
    }
    const page = takePage(blocks, start, caps);
    return { view: 'outline', packageHash: model.pkg.sourceHash, totalBlocks: blocks.length, blocks: page.items, nextCursor: page.nextCursor };
}

export interface DocxInspectArgs {
    view?: 'overview' | 'outline' | 'styles';
    cursor?: string;
    from?: string;
    refs?: unknown;
    fields?: unknown;
}

export function inspectDocx(pkg: OoxmlPackage, args: DocxInspectArgs = {}): Record<string, unknown> {
    const model = openDocx(pkg);
    if (args.view === 'styles') return stylesView(model, args) as unknown as Record<string, unknown>;
    const caps = inspectCaps();
    return args.view === 'outline' ? outline(model, args, caps) : overview(model, caps);
}

export function run(pkg: OoxmlPackage, args: unknown): { result: Record<string, unknown> } {
    return { result: inspectDocx(pkg, (args && typeof args === 'object' ? args : {}) as DocxInspectArgs) };
}
