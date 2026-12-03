/**
 * Table formatting of a Word document (docx.edit):
 *
 *   set_table_style   w:tblStyle and w:tblLook of the named tables; a built-in style the document
 *                     lacks is added to styles.xml first (./tableStyles.mts); direct table borders
 *                     and cell borders and shading go unless keepDirect, since they hide the style
 *   format_table      cell shading (w:shd), borders (the table's w:tblBorders, or each named cell's
 *                     w:tcBorders), the table's place (w:jc) and width (w:tblW), cells' vertical
 *                     alignment (w:vAlign) and bold text
 */
import type { ElementPatch } from '../elementPatch.mts';
import type { Color } from '../pptx/drawingXml.mts';
import { insertAt, type XmlElement } from '../xmlSpans.mts';
import { textRuns } from './docFacts.mts';
import { count, runProps, type WordEditContext, type WordOpHandler } from './formatContext.mts';
import { wordColor, writeRun } from './lookWrite.mts';
import type { DocxParagraph } from './model.mts';
import { WordArgs } from './opArgs.mts';
import { cellParagraphs, resolveRefs, type CellRef } from './refs.mts';
import { findStyle, styleLabel } from './styleSheet.mts';
import { builtinTableStyle, builtinTableStyleNames, tableNormalXml } from './tableStyles.mts';
import { rowCells, tableRows } from './tableGrid.mts';
import { targetSource, targetTables } from './targets.mts';
import { prefixOf } from '../runText.mts';
import { wChild } from './wordXml.mts';

const bodyAt = (ctx: WordEditContext): { part: string; source: string } => ({ part: ctx.model.body.part, source: ctx.model.body.doc.source });

function tableProps(ctx: WordEditContext, n: number, i: number): ElementPatch | null {
    const tbl = ctx.model.tables[n - 1] as XmlElement;
    const tblPr = wChild(tbl, 'tblPr');
    const label = `table ${n}`;
    return tblPr ? ctx.plan.patch(bodyAt(ctx), tblPr, { label }) : ctx.plan.ensure(bodyAt(ctx), tbl, 'w:tblPr', i, { label });
}

function cellProps(ctx: WordEditContext, cell: { tc: XmlElement; table: number }, i: number): ElementPatch | null {
    const tcPr = wChild(cell.tc, 'tcPr');
    const label = `a cell of table ${cell.table}`;
    return tcPr ? ctx.plan.patch(bodyAt(ctx), tcPr, { label }) : ctx.plan.ensure(bodyAt(ctx), cell.tc, 'w:tcPr', i, { label });
}

function allCells(ctx: WordEditContext, n: number): CellRef[] {
    const tbl = ctx.model.tables[n - 1] as XmlElement;
    return tableRows(tbl).flatMap((tr, r) => rowCells(tr).map((c) => ({ table: n, row: r + 1, column: c.column, tc: c.tc })));
}

/** The style id to use: one the document has, or a built-in one added to styles.xml. */
function tableStyleId(ctx: WordEditContext, name: string, a: WordArgs): string | undefined {
    const own = findStyle(ctx.sheet, name, 'table');
    if (own) return own.style.id;
    const builtin = builtinTableStyle(name, ctx.sheet.theme);
    if (!builtin) {
        const known = [...ctx.sheet.entries.values()].filter((e) => e.style.type === 'table').map((e) => e.style.name).slice(0, 8);
        return a.fail(`there is no table style "${name}". Use one of ${[...known, ...builtinTableStyleNames()].join(', ')}.`);
    }
    if (!ctx.sheet.doc || !ctx.sheet.part) return a.fail('this document has no styles part to hold a table style.');
    if (!ctx.addedStyles.has(builtin.id)) {
        const root = ctx.sheet.doc.root;
        const w = prefixOf(root);
        const base = ctx.sheet.entries.has('TableNormal') || ctx.addedStyles.has('TableNormal') ? '' : tableNormalXml(w);
        if (base) ctx.addedStyles.add('TableNormal');
        ctx.plan.add(ctx.sheet.part, [insertAt(root.inner.end, base + builtin.xml(w))]);
        ctx.addedStyles.add(builtin.id);
        ctx.changes.styles.add(builtin.id);
    }
    return builtin.id;
}

interface Look { firstRow: boolean; lastRow: boolean; firstColumn: boolean; lastColumn: boolean; noHBand: boolean; noVBand: boolean }

function writeLook(tblPr: ElementPatch | null, look: Look, i: number): void {
    const bits = (look.firstRow ? 0x20 : 0) | (look.lastRow ? 0x40 : 0) | (look.firstColumn ? 0x80 : 0) | (look.lastColumn ? 0x100 : 0) | (look.noHBand ? 0x200 : 0) | (look.noVBand ? 0x400 : 0);
    const el = tblPr?.child('w:tblLook', i, { fresh: true });
    el?.setAttribute('w:val', bits.toString(16).toUpperCase().padStart(4, '0'), i);
    for (const [name, on] of Object.entries(look)) el?.setAttribute(`w:${name}`, on ? '1' : '0', i);
}

function dropDirect(ctx: WordEditContext, n: number, i: number): number {
    let cells = 0;
    for (const cell of allCells(ctx, n)) {
        const tcPr = wChild(cell.tc, 'tcPr');
        if (!wChild(tcPr, 'tcBorders') && !wChild(tcPr, 'shd')) continue;
        const patch = cellProps(ctx, cell, i);
        patch?.removeChild('w:tcBorders', i);
        patch?.removeChild('w:shd', i);
        cells += 1;
    }
    return cells;
}

function readLook(a: WordArgs): Look {
    return {
        firstRow: a.boolean('headerRow') ?? true, lastRow: false, firstColumn: a.boolean('firstColumn') ?? false, lastColumn: false,
        noHBand: !(a.boolean('bandedRows') ?? true), noVBand: true,
    };
}

/** One table: its style and look; without keepDirect its direct borders and shading go. The number of elements cleared. */
function styleTable(ctx: WordEditContext, n: number, how: { id: string; look: Look; keepDirect: boolean }, i: number): number {
    const { id, look, keepDirect } = how;
    const tblPr = tableProps(ctx, n, i);
    tblPr?.child('w:tblStyle', i)?.setAttribute('w:val', id, i);
    writeLook(tblPr, look, i);
    ctx.changes.tables.add(n);
    if (keepDirect) return 0;
    const direct = wChild(wChild(ctx.model.tables[n - 1] as XmlElement, 'tblPr'), 'tblBorders') ? 1 : 0;
    if (direct) tblPr?.removeChild('w:tblBorders', i);
    return direct + dropDirect(ctx, n, i);
}

export const setTableStyle: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const name = a.text('style', { required: true });
    const tables = targetTables(ctx, a);
    const look = readLook(a);
    const keepDirect = a.boolean('keepDirect') === true;
    if (a.error || !name || !tables) return { error: a.error as string };
    const id = tableStyleId(ctx, name, a);
    if (!id) return { error: a.error as string };
    const cleared = tables.reduce((sum, n) => sum + styleTable(ctx, n, { id, look, keepDirect }, i), 0);
    const added = ctx.addedStyles.has(id) ? ' (added to the document)' : '';
    const direct = cleared ? '; direct borders and shading removed so the style shows' : '';
    return { summary: `Gave ${count(tables.length, 'table')} the style ${styleLabel(findStyle(ctx.sheet, id), id)}${added}${direct}.`, refs: tables.map((n) => `t${n}`) };
};

type BorderSpec = 'all' | 'outside' | 'inside' | 'none' | { color?: Color; widthPt?: number };

function readBorders(a: WordArgs): BorderSpec | undefined {
    const raw = a.op.borders;
    if (raw === undefined || raw === null) return undefined;
    if (raw === 'all' || raw === 'outside' || raw === 'inside' || raw === 'none') return raw;
    const line = a.line('borders');
    return line && line !== 'none' ? { ...(line.color ? { color: line.color } : {}), ...(line.widthPt !== undefined ? { widthPt: line.widthPt } : {}) } : a.fail('"borders" must be all, outside, inside, none or {color?, width?}.');
}

const SIDES = ['w:top', 'w:left', 'w:bottom', 'w:right', 'w:insideH', 'w:insideV'];

function writeBorders(holder: ElementPatch | null, name: string, spec: BorderSpec, ctx: WordEditContext, i: number): void {
    const el = holder?.child(name, i, { fresh: true });
    const style = typeof spec === 'object' ? spec : {};
    const color = style.color ? wordColor(style.color, ctx.sheet.theme).val : 'auto';
    const size = String(Math.max(2, Math.round((style.widthPt ?? 0.5) * 8)));
    const on = (side: string): boolean => spec === 'all' || typeof spec === 'object' || (spec === 'outside' ? !side.includes('inside') : spec === 'inside' && side.includes('inside'));
    for (const side of SIDES) {
        const b = el?.child(side, i);
        b?.setAttribute('w:val', on(side) ? 'single' : 'nil', i);
        if (on(side)) {
            b?.setAttribute('w:sz', size, i);
            b?.setAttribute('w:space', '0', i);
            b?.setAttribute('w:color', color, i);
        }
    }
}

function writeShading(patch: ElementPatch | null, fill: Color | 'none', ctx: WordEditContext, i: number): void {
    if (fill === 'none') {
        patch?.removeChild('w:shd', i);
        return;
    }
    const { val, themeColor } = wordColor(fill, ctx.sheet.theme);
    const shd = patch?.child('w:shd', i, { fresh: true });
    shd?.setAttribute('w:val', 'clear', i);
    shd?.setAttribute('w:color', 'auto', i);
    shd?.setAttribute('w:fill', val, i);
    if (themeColor) shd?.setAttribute('w:themeFill', themeColor, i);
}

interface TableFormat { shading?: Color | 'none'; borders?: BorderSpec; align?: 'left' | 'center' | 'right'; width?: 'page' | 'auto'; cellAlign?: 'top' | 'center' | 'bottom'; bold?: boolean }

function readFormat(a: WordArgs): TableFormat {
    const out: TableFormat = {};
    const shading = a.color('shading', { none: true });
    if (shading) out.shading = shading;
    const borders = readBorders(a);
    if (borders) out.borders = borders;
    const align = a.oneOf('align', ['left', 'center', 'right'] as const);
    if (align) out.align = align;
    const width = a.oneOf('width', ['page', 'auto'] as const);
    if (width) out.width = width;
    const cellAlign = a.oneOf('cellAlign', ['top', 'center', 'bottom'] as const);
    if (cellAlign) out.cellAlign = cellAlign;
    const bold = a.boolean('bold');
    if (bold !== undefined) out.bold = bold;
    return out;
}

function formatWholeTable(ctx: WordEditContext, n: number, f: TableFormat, i: number): void {
    if (!f.borders && !f.align && !f.width) return;
    const tblPr = tableProps(ctx, n, i);
    if (f.borders) writeBorders(tblPr, 'w:tblBorders', f.borders, ctx, i);
    if (f.align) tblPr?.child('w:jc', i)?.setAttribute('w:val', f.align, i);
    if (f.width) {
        const tblW = tblPr?.child('w:tblW', i, { fresh: true });
        tblW?.setAttribute('w:w', f.width === 'page' ? '5000' : '0', i);
        tblW?.setAttribute('w:type', f.width === 'page' ? 'pct' : 'auto', i);
    }
}

function formatCells(ctx: WordEditContext, cells: readonly CellRef[], f: TableFormat, whole: boolean, i: number): void {
    for (const cell of cells) {
        const cellBorders = f.borders && !whole;
        if (!f.shading && !cellBorders && !f.cellAlign) continue;
        const tcPr = cellProps(ctx, cell, i);
        if (cellBorders) writeBorders(tcPr, 'w:tcBorders', f.borders as BorderSpec, ctx, i);
        if (f.shading) writeShading(tcPr, f.shading, ctx, i);
        if (f.cellAlign) tcPr?.child('w:vAlign', i)?.setAttribute('w:val', f.cellAlign, i);
    }
    if (f.bold === undefined) return;
    for (const p of cellParagraphs(ctx.model, cells)) boldRuns(ctx, p, f.bold, i);
}

function boldRuns(ctx: WordEditContext, p: DocxParagraph, bold: boolean, i: number): void {
    for (const run of textRuns(p)) writeRun(runProps(ctx, p.story, run, i, `a run of paragraph ${p.id}`), { bold }, i, ctx.sheet.theme);
}

export const formatTable: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const f = readFormat(a);
    const src = targetSource(op);
    const named = src.tables === undefined ? resolveRefs(ctx.model, Array.isArray(src.refs) ? src.refs : [src.refs]) : null;
    const tables = targetTables(ctx, a);
    if (a.error || !tables) return { error: a.error as string };
    if (!Object.keys(f).length) return a.refuse('give at least one of shading, borders, align, width, cellAlign, bold.');
    const refs: string[] = [];
    for (const n of tables) {
        const ranged = named?.cells.filter((c) => c.table === n) ?? [];
        const whole = !ranged.length;
        if (whole) formatWholeTable(ctx, n, f, i);
        else if (f.align || f.width) return a.refuse('align and width are about a whole table: name it as "t2", not as cells.');
        formatCells(ctx, whole ? allCells(ctx, n) : ranged, f, whole, i);
        ctx.changes.tables.add(n);
        refs.push(whole ? `t${n}` : `t${n} (${ranged.length} cells)`);
    }
    return { summary: `Formatted ${refs.join(', ')}: ${Object.keys(f).join(', ')}.`, refs: tables.map((n) => `t${n}`) };
};
