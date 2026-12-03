/**
 * The summary the "cells" view starts with when no range is asked: per sheet where the data
 * is, the header row, each column's header, kind and number format, tables, frozen panes,
 * formula counts, merges, conditional formats and validations, warnings (numbers stored as
 * text, mixed number formats in a column), and the first rows as lines. One streaming pass
 * per sheet, over at most SUMMARY_ROWS rows.
 *
 *   workbookSummary(reader, { sheet?, maxChars })   the text
 */
import { columnIndex, columnLetters, rangeName, type CellRange } from './cellRef.mts';
import { readCell, type ReadEnv } from './cellRead.mts';
import { clip, PENDING_NOTE, rowLine } from './cellLines.mts';
import { conditionalFormats, dataValidations, frozenPanes, headerGuess } from './inspectSheet.mts';
import { sheetCharts } from './linkedParts.mts';
import type { WorkbookReader } from './reader.mts';
import { mergedRanges } from './sheetFacts.mts';
import { sheetRef } from './sheetRef.mts';
import { scanSheet, type CellInfo, type RowInfo, type SheetScan } from './sheetScan.mts';
import { headerRowOf, sheetTables, type TableInfo } from './tables.mts';
import type { SheetEntry } from './workbook.mts';
import { attributeValue, firstChild } from '../xmlSpans.mts';

/** Rows read per sheet for the column facts. */
const SUMMARY_ROWS = 5000;
/** Rows shown as lines per sheet. */
const SAMPLE_LINES = 3;

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

class ColumnFacts {
    kinds = new Map<string, number>();
    formats = new Map<string, number>();
    textNumbers: string[] = [];
    formulas = 0;
    firstFormula = '';

    add(cell: CellInfo, env: ReadEnv): void {
        const r = readCell(cell, env);
        const kind = r.formula !== undefined ? 'formula' : r.kind;
        this.kinds.set(kind, (this.kinds.get(kind) ?? 0) + 1);
        if (r.kind === 'number' || r.kind === 'date') this.formats.set(r.numberFormat ?? 'General', (this.formats.get(r.numberFormat ?? 'General') ?? 0) + 1);
        if (r.formula !== undefined) {
            this.formulas += 1;
            this.firstFormula ||= `${r.address} =${clip(r.formula, 60)}`;
        }
        const text = r.kind === 'string' && r.formula === undefined ? String(r.value ?? '').trim() : '';
        if (text && Number.isFinite(Number(text.split(',').join('')))) this.textNumbers.push(r.address);
    }

    kind(): string {
        const sorted = [...this.kinds].filter(([k]) => k !== 'empty').sort((a, b) => b[1] - a[1]);
        if (!sorted.length) return 'empty';
        return sorted.length > 1 && (sorted[1]?.[1] ?? 0) * 10 >= (sorted[0]?.[1] ?? 0) ? `${sorted[0]?.[0]}/${sorted[1]?.[0]}` : (sorted[0]?.[0] as string);
    }

    format(): string {
        const top = [...this.formats].sort((a, b) => b[1] - a[1])[0];
        return top && top[0] !== 'General' ? ` ${JSON.stringify(top[0])}` : '';
    }
}

interface SheetPass { scan: SheetScan; columns: Map<number, ColumnFacts>; rowsRead: number; lines: RowInfo[] }

const TEXT_TYPES = new Set(['s', 'inlineStr', 'str']);

/** One pass over the first rows; the header is the table's, else a first data row of text only. */
function passOf(reader: WorkbookReader, part: string, tableHeader: number | null): SheetPass & { header: number | null } {
    const columns = new Map<number, ColumnFacts>();
    const lines: RowInfo[] = [];
    let rowsRead = 0;
    let env: ReadEnv | null = null;
    let header = tableHeader;
    let seenData = false;
    const scan = scanSheet(reader.draft.text(part), {
        partName: part,
        wantRow: (r) => r <= SUMMARY_ROWS * 4 && rowsRead < SUMMARY_ROWS,
        onRow: (row) => {
            rowsRead += 1;
            env ??= reader.envOf({ shared: new Map() } as unknown as SheetScan);
            const data = row.cells.filter((c) => c.hasData);
            if (!seenData && data.length && header === null && data.every((c) => TEXT_TYPES.has(c.type ?? ''))) header = row.r;
            if (data.length) seenData = true;
            for (const cell of data) {
                if (header !== null && row.r <= header) continue;
                let facts = columns.get(cell.col);
                if (!facts) columns.set(cell.col, (facts = new ColumnFacts()));
                facts.add(cell, env);
            }
            if (lines.length < SAMPLE_LINES + 1 && row.cells.some((c) => c.hasData)) lines.push(row);
        },
    });
    return { scan, columns, rowsRead, lines, header };
}

function columnLine(pass: SheetPass, headerCells: Map<number, string>): string {
    const cols = [...new Set([...pass.columns.keys(), ...headerCells.keys()])].sort((a, b) => a - b).slice(0, 40);
    return cols.map((col) => {
        const facts = pass.columns.get(col);
        const name = headerCells.get(col);
        return `${columnLetters(col)}${name ? ` ${JSON.stringify(clip(name, 40))}` : ''} ${facts ? `${facts.kind()}${facts.format()}` : 'empty'}`;
    }).join(' · ');
}

function warnings(pass: SheetPass): string[] {
    const out: string[] = [];
    for (const [col, facts] of [...pass.columns].sort((a, b) => a[0] - b[0])) {
        const letter = columnLetters(col);
        const numbers = (facts.kinds.get('number') ?? 0) + (facts.kinds.get('date') ?? 0);
        if (facts.textNumbers.length && numbers >= facts.textNumbers.length) {
            out.push(`${letter}: ${facts.textNumbers.length} number${facts.textNumbers.length > 1 ? 's' : ''} stored as text (${facts.textNumbers.slice(0, 4).join(',')}${facts.textNumbers.length > 4 ? ',…' : ''})`);
        }
        const formats = [...facts.formats].sort((a, b) => b[1] - a[1]);
        if (formats.length > 1) out.push(`${letter}: mixed formats (${formats.slice(0, 3).map(([f, n]) => `${JSON.stringify(f)}×${n}`).join(', ')})`);
    }
    return out;
}

type Header = ReturnType<typeof headerGuess>;

/** "201 rows × 8 columns; header row 1; frozen 1 row, 0 columns; table Sales A1:D9 (TableStyleMedium2)". */
function factsLine(reader: WorkbookReader, pass: SheetPass, data: CellRange, header: Header, tables: readonly TableInfo[]): string {
    const frozen = frozenPanes(pass.scan);
    return [
        `${plural(data.bottom - data.top + 1, 'row')} × ${plural(data.right - data.left + 1, 'column')}`,
        header ? `header row ${header.row}` : 'no header row',
        frozen ? `frozen ${plural(frozen.rows, 'row')}, ${plural(frozen.columns, 'column')}` : '',
        ...tables.map((t) => `table ${t.displayName} ${rangeName(t.ref)}${tableStyle(reader, t.part)}`),
    ].filter(Boolean).join('; ');
}

/** Formulas, merges, conditional formats, validations and charts of the sheet. */
function extraLine(reader: WorkbookReader, pass: SheetPass, part: string): string {
    const formulas = [...pass.columns.values()].reduce((n, f) => n + f.formulas, 0);
    const first = [...pass.columns.values()].find((f) => f.firstFormula)?.firstFormula;
    const merges = mergedRanges(pass.scan);
    const charts = sheetCharts(reader.draft, part).length;
    const extra = [
        formulas ? `formulas ${formulas}${first ? ` (first ${first})` : ''}` : 'no formulas',
        merges.length ? `merges ${merges.slice(0, 6).map(rangeName).join(' ')}${merges.length > 6 ? ' …' : ''}` : '',
        ...conditionalFormats(pass.scan).slice(0, 4).map((c) => `conditional ${c.range} ${c.kinds.join('+')}`),
        ...dataValidations(pass.scan).slice(0, 4).map((v) => `validation ${v.range} ${v.type}`),
        charts ? `charts ${charts}` : '',
    ].filter(Boolean);
    return `  ${extra.join(' · ')}${pass.rowsRead >= SUMMARY_ROWS ? ` (facts from the first ${SUMMARY_ROWS} rows)` : ''}`;
}

function sheetBlock(reader: WorkbookReader, entry: SheetEntry): string[] {
    const state = entry.state === 'visible' ? '' : ` (${entry.state})`;
    if (entry.kind !== 'worksheet' || !entry.part || !reader.draft.hasPart(entry.part)) return [`sheet ${sheetRef(entry.name)}${state}: ${entry.kind}, no cells`];
    const tables = sheetTables(reader.draft, entry.part);
    const pass = passOf(reader, entry.part, tables.length === 1 ? headerRowOf(tables[0] as TableInfo) : null);
    const data = pass.scan.data;
    if (!data) return [`sheet ${sheetRef(entry.name)}${state}: empty`];
    const env = reader.envOf(pass.scan);
    const header = pass.header === null ? null : headerGuess({ ...pass.scan, rows: new Map(pass.lines.map((row) => [row.r, row])) }, env, pass.header);
    const headerCells = new Map((header?.cells ?? []).map((c) => [columnIndex(c.column), c.text]));
    const lines = [
        `sheet ${sheetRef(entry.name, data)}${state}: ${factsLine(reader, pass, data, header, tables)}`,
        `  columns: ${columnLine(pass, headerCells)}`,
        extraLine(reader, pass, entry.part),
    ];
    const warned = warnings(pass);
    if (warned.length) lines.push(`  ! ${warned.slice(0, 6).join(' · ')}`);
    const sample = pass.lines.slice(0, SAMPLE_LINES + (header ? 1 : 0)).map((row) => rowLine(row, data, env)).filter((l): l is string => Boolean(l));
    lines.push(...sample.map((l) => `  ${l}`));
    if (sample.some((l) => l.includes('→ ?'))) lines.push(`  ${PENDING_NOTE}`);
    return lines;
}

function tableStyle(reader: WorkbookReader, part: string): string {
    const info = firstChild(reader.draft.xml(part).root, 'tableStyleInfo');
    const name = info ? attributeValue(info, 'name') : undefined;
    return name ? ` (${name})` : '';
}

/** The summary text of the workbook (or of one sheet). */
export function workbookSummary(reader: WorkbookReader, options: { sheet?: unknown; maxChars: number }): string {
    const { wb } = reader;
    const only = options.sheet !== undefined && options.sheet !== '' ? reader.worksheet(options.sheet) : null;
    if (typeof only === 'string') return only;
    const hidden = wb.sheets.filter((s) => s.state !== 'visible').length;
    const out = [`workbook ${wb.sheets.length} sheet${wb.sheets.length === 1 ? '' : 's'}${hidden ? ` (${hidden} hidden)` : ''}; date system ${wb.date1904 ? '1904' : '1900'}${wb.definedNames.length ? `; ${wb.definedNames.length} defined names` : ''}`];
    let chars = out[0]?.length ?? 0;
    for (const entry of only ? [only] : wb.sheets) {
        const block = sheetBlock(reader, entry);
        const size = block.reduce((n, l) => n + l.length + 1, 0);
        if (options.maxChars > 0 && chars + size > options.maxChars * 0.9 && out.length > 1) {
            out.push(`(more sheets: read them with sheet:"<name>")`);
            break;
        }
        out.push(...block);
        chars += size;
    }
    out.push('Read rows with range:"Sheet!A1:H60" (or refs); cell formats with fields:["format"].');
    return out.join('\n');
}
