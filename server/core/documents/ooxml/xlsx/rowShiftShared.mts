/**
 * Shared formulas (one formula text on the first cell, the other cells of the group derived
 * from it by their offset) when rows are inserted or deleted: a group stays shared when every
 * cell's own formula, moved for the change (./rowShift.mts, ./rowDelete.mts), is still the
 * first cell's new text moved by the cell's new offset. Otherwise the group is written out: each
 * cell gets its own formula text (as it reads before the change; the formula pass after this
 * one moves it). A group whose first cell is deleted is always written out; its cells in
 * deleted rows are left to go with their rows.
 *
 *   unshareWhereNeeded(ctx, ins, target, contextOf)    for an insert
 *   unshareForMove(ctx, move, target, contextOf)        for any row move ({ row, formula, doing })
 *   both splice every worksheet with such a group and return the number of sheets where a group
 *   was written out
 */
import { XlsxRefusal, type XlsxEditContext } from './editContext.mts';
import { FormulaSyntaxError } from './formulaLexer.mts';
import { shiftFormula } from './formulaRewrite.mts';
import { insertRowsInFormula, shiftedRow, type RowInsert } from './rowShift.mts';
import type { SharedGroup, SheetScan } from './sheetScan.mts';
import { attributeValue, escapeText, firstChild, replaceNode, type Splice, type XmlElement } from '../xmlSpans.mts';

interface Member { row: number; col: number; f: XmlElement }

function membersOf(scan: SheetScan): Map<string, Member[]> {
    const out = new Map<string, Member[]>();
    for (const row of scan.rows.values()) {
        for (const cell of row.cells) {
            const f = firstChild(cell.el, 'f');
            if (!f || attributeValue(f, 't') !== 'shared') continue;
            const si = attributeValue(f, 'si') ?? '';
            const list = out.get(si) ?? [];
            list.push({ row: cell.row, col: cell.col, f });
            out.set(si, list);
        }
    }
    return out;
}

/** The formula of one cell of the group, as it reads before the insert. */
function ownFormula(group: SharedGroup, m: Member): string {
    const master = group.master as { row: number; col: number };
    if (m.row === master.row && m.col === master.col) return group.formula;
    return shiftFormula(group.formula, m.row - master.row, m.col - master.col) ?? group.formula;
}

/** Rows moved on one sheet: a row's new number (null: deleted), a formula moved for it, and the change in words. */
export interface RowMove {
    row: (r: number) => number | null;
    formula: (text: string, sheet: string | null) => string | null;
    doing: string;
}

interface GroupCheck { move: RowMove; sheet: string | null; moves: boolean }

function staysShared(group: SharedGroup, members: Member[], check: GroupCheck): boolean {
    const master = group.master as { row: number; col: number };
    const moved = (r: number): number | null => (check.moves ? check.move.row(r) : r);
    const rewrite = (text: string): string => check.move.formula(text, check.sheet) ?? text;
    const head = rewrite(group.formula);
    const masterRow = moved(master.row);
    if (masterRow === null) return false;
    return members.every((m) => {
        const row = moved(m.row);
        if (row === null) return true;
        const expected = rewrite(ownFormula(group, m));
        const derived = shiftFormula(head, row - masterRow, m.col - master.col) ?? head;
        return derived === expected;
    });
}

function writtenOut(group: SharedGroup, members: Member[], check: GroupCheck): Splice[] {
    return members
        .filter((m) => !check.moves || check.move.row(m.row) !== null)
        .map((m) => replaceNode(m.f, `<${m.f.name}>${escapeText(ownFormula(group, m))}</${m.f.name}>`));
}

function inAnyGroup(scan: SheetScan): (r: number) => boolean {
    const ranges = [...scan.shared.values()].map((g) => g.ref).filter((r) => r !== null);
    return (r) => ranges.some((range) => r >= range.top && r <= range.bottom);
}

function sheetSplices(ctx: XlsxEditContext, part: string, check: GroupCheck): Splice[] {
    const light = ctx.scan(part, { shallow: true });
    if (!light.shared.size) return [];
    const scan = ctx.scan(part, { wantRow: inAnyGroup(light) });
    const splices: Splice[] = [];
    for (const [si, members] of membersOf(scan)) {
        const group = scan.shared.get(si);
        if (!group?.master || staysShared(group, members, check)) continue;
        splices.push(...writtenOut(group, members, check));
    }
    return splices;
}

export function unshareWhereNeeded(ctx: XlsxEditContext, ins: RowInsert, target: string, contextOf: ReadonlyMap<string, string>): number {
    const quiet: RowInsert = { ...ins, report: { endingAbove: [] } };
    const move: RowMove = { row: (r) => shiftedRow(r, quiet), formula: (text, sheet) => insertRowsInFormula(text, quiet, sheet), doing: 'inserted' };
    return unshareForMove(ctx, move, target, contextOf);
}

export function unshareForMove(ctx: XlsxEditContext, move: RowMove, target: string, contextOf: ReadonlyMap<string, string>): number {
    let groups = 0;
    for (const s of ctx.workbook().sheets) {
        if (s.kind !== 'worksheet' || !s.part || !ctx.draft.hasPart(s.part) || !ctx.draft.text(s.part).includes('shared')) continue;
        try {
            const splices = sheetSplices(ctx, s.part, { move, sheet: contextOf.get(s.part) ?? null, moves: s.part === target });
            if (!splices.length) continue;
            ctx.draft.splice(s.part, splices);
            groups += 1;
        } catch (err) {
            if (!(err instanceof FormulaSyntaxError)) throw err;
            throw new XlsxRefusal(`A shared formula on "${s.name}" could not be read, so rows cannot be ${move.doing} safely.`);
        }
    }
    return groups;
}
