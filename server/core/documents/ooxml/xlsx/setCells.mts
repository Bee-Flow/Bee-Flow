/**
 * set_cells { sheet, cells: { "B2": value | { formula } | { value, numberFormat } | { date } } }
 *
 * Each cell keeps its format (a new cell takes the format its row or column shows);
 * strings go to the shared strings part when the workbook has one, else inline; a
 * formula is written without a cached value so Excel computes it on open. A table
 * header cell also renames its table column (and every structured reference to it).
 * Refused: a cell inside a merge other than its first cell, part of an array
 * formula, a totals-row cell of a table, a non-text table header, a locked cell on a
 * protected sheet without acknowledgement, and without `replaceFormula: true` a cell
 * that holds a formula, or a formula over a value in a column that holds formulas
 * elsewhere (existing totals and calculations stay unless the person asked).
 * Overwriting the first cell of a shared formula first gives every other cell of the
 * group its own formula.
 */
import { cellName, parseCell } from './cellRef.mts';
import { readCellInput, type CellInput } from './cellInput.mts';
import { writeCellXml } from './cellWrite.mts';
import { XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { cellRefs } from './editReview.mts';
import { rewriteFormulaSites } from './formulaSites.mts';
import { renameTableColumnInFormula, shiftFormula } from './formulaRewrite.mts';
import { assertWritable, cellAt, prefixOf, writeGuard } from './sheetFacts.mts';
import type { SheetScan } from './sheetScan.mts';
import { planRows, type RowPlan } from './sheetWriter.mts';
import { headerRowOf, renameTableColumn, sheetTables, type TableInfo } from './tables.mts';
import { escapeText, firstChild, replaceNode, type Splice } from '../xmlSpans.mts';

interface Target {
    row: number;
    col: number;
    address: string;
    input: CellInput;
}

function readTargets(cells: unknown): Target[] {
    if (!cells || typeof cells !== 'object' || Array.isArray(cells)) throw new XlsxRefusal('set_cells needs "cells": an object from a cell address (such as "B2") to its value.');
    const out = new Map<string, Target>();
    for (const [address, raw] of Object.entries(cells as Record<string, unknown>)) {
        const cell = parseCell(address.trim());
        if (!cell) throw new XlsxRefusal(`"${address}" is not a cell address such as B7.`);
        const input = readCellInput(raw, address);
        if (typeof input === 'string') throw new XlsxRefusal(input);
        const name = cellName(cell.row, cell.col);
        out.set(name, { row: cell.row, col: cell.col, address: name, input });
    }
    if (!out.size) throw new XlsxRefusal('set_cells needs at least one cell.');
    return [...out.values()];
}

interface HeaderRename {
    table: TableInfo;
    index: number;
    from: string;
    to: string;
}

function tableCheck(tables: TableInfo[], t: Target, sheet: string): HeaderRename | null {
    for (const table of tables) {
        const { ref } = table;
        if (t.col < ref.left || t.col > ref.right || t.row < ref.top || t.row > ref.bottom) continue;
        if (table.totalsRows > 0 && t.row > ref.bottom - table.totalsRows) {
            throw new XlsxRefusal(`${t.address} on "${sheet}" is in the totals row of table ${table.displayName}; the totals row cannot be changed this way.`);
        }
        if (t.row !== headerRowOf(table)) return null;
        const index = t.col - ref.left;
        const column = table.columns[index];
        if (t.input.content.kind !== 'string' || !t.input.content.value.trim()) throw new XlsxRefusal(`${t.address} is a header of table ${table.displayName}; a table header must be text.`);
        const to = t.input.content.value;
        const clash = table.columns.find((c, i) => i !== index && c.name.toLowerCase() === to.toLowerCase());
        if (clash) throw new XlsxRefusal(`Table ${table.displayName} already has a column called "${clash.name}"; column names in a table must differ.`);
        return column && column.name !== to ? { table, index, from: column.name, to } : null;
    }
    return null;
}

/** Shared-formula groups whose first cell is overwritten while other cells use its formula. */
function mastersToUnshare(scan: SheetScan, targets: Target[]): Set<string> {
    const out = new Set<string>();
    for (const group of scan.shared.values()) {
        if (!group.master || group.dependantCount === 0) continue;
        const { row, col } = group.master;
        if (targets.some((t) => t.row === row && t.col === col)) out.add(group.si);
    }
    return out;
}

/** Every other cell of the groups gets its own formula: the first cell's, moved to it. */
function unshareSplices(scan: SheetScan, groups: Set<string>, skip: Set<string>): Splice[] {
    const splices: Splice[] = [];
    const p = prefixOf(scan);
    for (const si of groups) {
        const group = scan.shared.get(si);
        if (!group?.master) continue;
        for (const d of group.dependants) {
            if (skip.has(cellName(d.row, d.col))) continue;
            const f = cellAt(scan, d.row, d.col)?.el;
            const fEl = f ? firstChild(f, 'f') : undefined;
            if (!fEl) continue;
            const formula = shiftFormula(group.formula, d.row - group.master.row, d.col - group.master.col) ?? group.formula;
            splices.push(replaceNode(fEl, `<${p}f>${escapeText(formula)}</${p}f>`));
        }
    }
    return splices;
}

function scanForTargets(ctx: XlsxEditContext, part: string, targets: Target[]): { scan: SheetScan; unshare: Set<string> } {
    const rows = new Set(targets.map((t) => t.row));
    const first = ctx.scan(part, { wantRow: (r) => rows.has(r), shallow: true });
    const unshare = mastersToUnshare(first, targets);
    if (!unshare.size) return { scan: first, unshare };
    const groups = ctx.scan(part, { wantShared: unshare }).shared;
    for (const si of unshare) for (const d of groups.get(si)?.dependants ?? []) rows.add(d.row);
    return { scan: ctx.scan(part, { wantRow: (r) => rows.has(r), wantShared: unshare }), unshare };
}

function renameHeaders(ctx: XlsxEditContext, renames: HeaderRename[]): void {
    for (const r of renames) {
        renameTableColumn(ctx.draft, r.table, r.index, r.to);
        const names = new Set([r.table.displayName, r.table.name]);
        rewriteFormulaSites(ctx.draft, ctx.workbook(), {
            formula: (text) => {
                let next: string | null = null;
                for (const name of names) next = renameTableColumnInFormula(next ?? text, name, r.from, r.to) ?? next;
                return next;
            },
        });
    }
}

/** Cells the call would overwrite a formula in, or put a formula over a value of a calculated column in. */
function formulaOverwrites(scan: SheetScan, targets: Target[]): { formulas: string[]; values: string[] } {
    const formulas: string[] = [];
    const values: string[] = [];
    for (const t of targets) {
        const cell = cellAt(scan, t.row, t.col);
        if (cell?.hasFormula) formulas.push(t.address);
        else if (cell?.hasData && t.input.content.kind === 'formula' && scan.formulaColumns.has(t.col)) values.push(t.address);
    }
    return { formulas, values };
}

function refuseFormulaOverwrite(scan: SheetScan, targets: Target[], sheet: string): void {
    const { formulas, values } = formulaOverwrites(scan, targets);
    if (!formulas.length && !values.length) return;
    const what = [
        formulas.length ? `the formula${formulas.length === 1 ? '' : 's'} in ${listed(formulas)}` : '',
        values.length ? `the value${values.length === 1 ? '' : 's'} in ${listed(values)} (a column with formulas)` : '',
    ].filter(Boolean).join(' and ');
    throw new XlsxRefusal(`set_cells would replace ${what} on "${sheet}". Existing formulas and totals stay unless the person asked to change them; if they did, repeat with replaceFormula: true.`);
}

function listed(addresses: string[]): string {
    return addresses.length <= 10 ? addresses.join(', ') : `${addresses.slice(0, 10).join(', ')} and ${addresses.length - 10} more`;
}

export function setCells(ctx: XlsxEditContext, args: { sheet?: unknown; cells?: unknown; replaceFormula?: unknown }): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const targets = readTargets(args.cells);
    const { scan, unshare } = scanForTargets(ctx, entry.part, targets);
    const guard = writeGuard(scan, entry.name);
    const tables = sheetTables(ctx.draft, entry.part);
    const renames: HeaderRename[] = [];
    for (const t of targets) {
        assertWritable(ctx, scan, guard, t.row, t.col);
        const rename = tableCheck(tables, t, entry.name);
        if (rename) renames.push(rename);
    }
    if (args.replaceFormula !== true) refuseFormulaOverwrite(scan, targets, entry.name);
    const plan = new Map<number, RowPlan>();
    for (const t of targets) {
        const row = plan.get(t.row) ?? { cells: new Map<number, string>() };
        row.cells.set(t.col, writeCellXml(ctx, scan, { row: t.row, col: t.col, input: t.input }));
        plan.set(t.row, row);
    }
    const skip = new Set(targets.map((t) => t.address));
    ctx.draft.splice(entry.part, [...planRows(scan, plan, prefixOf(scan)), ...unshareSplices(scan, unshare, skip)]);
    renameHeaders(ctx, renames);
    const formulas = targets.filter((t) => t.input.content.kind === 'formula').length;
    ctx.valuesChanged(entry.part, formulas > 0, targets.map((t) => ({ top: t.row, left: t.col, bottom: t.row, right: t.col })));
    const warnings = formulas ? [`Excel calculates the ${formulas} new formula${formulas === 1 ? '' : 's'} when the file is opened.`] : [];
    for (const r of renames) warnings.push(`Table ${r.table.displayName}: column "${r.from}" is now called "${r.to}".`);
    return { summary: `Set ${targets.length} cell${targets.length === 1 ? '' : 's'} on "${entry.name}": ${listed(targets.map((t) => t.address))}.`, warnings, refs: cellRefs(entry.name, targets), show: 'values' };
}

