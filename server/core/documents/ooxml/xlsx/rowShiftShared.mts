/**
 * Shared formulas (one formula text on the first cell, the other cells of the group derived
 * from it by their offset) when rows are inserted: a group stays shared when every cell's own
 * formula, moved for the insert (./rowShift.mts), is still the first cell's new text moved by
 * the cell's new offset. Otherwise the group is written out: each cell gets its own formula
 * text (as it reads before the insert; the formula pass after this one moves it).
 *
 *   unshareWhereNeeded(ctx, ins, contextOf)   splices on every worksheet with such a group;
 *                                             returns the number of sheets where a group was written out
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

interface GroupCheck { ins: RowInsert; sheet: string | null; moves: boolean }

function staysShared(group: SharedGroup, members: Member[], check: GroupCheck): boolean {
    const master = group.master as { row: number; col: number };
    const moved = (r: number): number => (check.moves ? shiftedRow(r, check.ins) : r);
    const rewrite = (text: string): string => insertRowsInFormula(text, check.ins, check.sheet) ?? text;
    const head = rewrite(group.formula);
    return members.every((m) => {
        const expected = rewrite(ownFormula(group, m));
        const derived = shiftFormula(head, moved(m.row) - moved(master.row), m.col - master.col) ?? head;
        return derived === expected;
    });
}

function writtenOut(group: SharedGroup, members: Member[]): Splice[] {
    return members.map((m) => replaceNode(m.f, `<${m.f.name}>${escapeText(ownFormula(group, m))}</${m.f.name}>`));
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
        splices.push(...writtenOut(group, members));
    }
    return splices;
}

export function unshareWhereNeeded(ctx: XlsxEditContext, ins: RowInsert, target: string, contextOf: ReadonlyMap<string, string>): number {
    const quiet: RowInsert = { ...ins, report: { endingAbove: [] } };
    let groups = 0;
    for (const s of ctx.workbook().sheets) {
        if (s.kind !== 'worksheet' || !s.part || !ctx.draft.hasPart(s.part) || !ctx.draft.text(s.part).includes('shared')) continue;
        try {
            const splices = sheetSplices(ctx, s.part, { ins: quiet, sheet: contextOf.get(s.part) ?? null, moves: s.part === target });
            if (!splices.length) continue;
            ctx.draft.splice(s.part, splices);
            groups += 1;
        } catch (err) {
            if (!(err instanceof FormulaSyntaxError)) throw err;
            throw new XlsxRefusal(`A shared formula on "${s.name}" could not be read, so rows cannot be inserted safely.`);
        }
    }
    return groups;
}
