/**
 * The Bee Flow catalogue's Table: column headers, dense rows on hairlines, figures right-aligned in tabular digits and
 * written in the table's own locale or the person's (./format.ts). The first text column names its row for a screen
 * reader (a rank number in front does not). The table is as wide as its content, up to the card; a wider one
 * scrolls sideways inside the card instead of stretching it.
 */
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { cellFormatOf, figureLocale, formatValue, isNumericFormat, type CellFormat } from './format';
import type { NodeProps } from './nodeProps';
import { evalProp, evalText, useA2uiEnv, type A2uiEnv, type NodeAt } from './renderEnv';

/** The most rows and columns a Table draws. */
const MAX_ROWS = 500;
const MAX_COLUMNS = 20;

interface Column {
    key: string;
    label: string;
    format: CellFormat;
    end: boolean;
}

function columnsOf(env: A2uiEnv, at: NodeAt, value: unknown): Column[] {
    if (!Array.isArray(value)) return [];
    const out: Column[] = [];
    for (const raw of value.slice(0, MAX_COLUMNS)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const col = raw as Record<string, unknown>;
        if (typeof col.key !== 'string') continue;
        const format = cellFormatOf(col.format);
        const align = col.align === 'end' || col.align === 'start' ? col.align : isNumericFormat(format) ? 'end' : 'start';
        // A label given as empty stays empty (a blank corner over the row names); only a missing label shows the key.
        const label = col.label === undefined || col.label === null ? col.key : evalText(env, at, col.label);
        out.push({ key: col.key, label, format, end: align === 'end' });
    }
    return out;
}

/** A row's cell for a column: by key in an object row, by position in an array row. */
function cellOf(row: unknown, column: Column, index: number): unknown {
    if (Array.isArray(row)) return row[index];
    if (row && typeof row === 'object') return Object.hasOwn(row, column.key) ? (row as Record<string, unknown>)[column.key] : undefined;
    return undefined;
}

/** The column that names a row: the first text column, else the first. */
function rowHeaderIndex(columns: ReadonlyArray<Pick<Column, 'format'>>): number {
    return Math.max(0, columns.findIndex(col => col.format === 'text'));
}

export function A2uiTable({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const columns = columnsOf(env, at, c.columns);
    const rows = evalProp(env, at, c.rows);
    if (columns.length === 0 || !Array.isArray(rows)) return null;
    const caption = evalText(env, at, c.caption);
    const currency = evalText(env, at, c.currency);
    const locale = figureLocale(evalText(env, at, c.locale), env.locale);
    const fmt = (value: unknown, column: Column) => formatValue(value, column.format, { locale, currency });
    const header = rowHeaderIndex(columns);
    const pad = 'px-3 first:pl-0 last:pr-0';
    return (
        <div {...shell.aria} data-a2ui="Table" className={cx('min-w-0 max-w-full overflow-x-auto', shell.className)}>
            <table className="w-auto border-collapse text-left">
                {caption && <caption className={cx(TEXT_SM, 'caption-top pb-2 text-left text-[var(--ui-text-muted)]')}>{caption}</caption>}
                <thead>
                    <tr className="border-b border-[var(--ui-border-strong)]">
                        {columns.map(col => (
                            <th
                                key={col.key}
                                scope="col"
                                className={cx(pad, TEXT_XS, 'whitespace-nowrap pb-1.5 align-bottom font-medium text-[var(--ui-text-muted)]', col.end ? 'text-right' : 'text-left')}
                            >
                                {col.label}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.slice(0, MAX_ROWS).map((row, r) => (
                        <tr key={r} className="border-b border-[var(--ui-border)] last:border-b-0">
                            {columns.map((col, i) => {
                                const className = cx(pad, 'py-2 align-top', col.end ? 'whitespace-nowrap text-right' : 'break-words text-left');
                                const text = fmt(cellOf(row, col, i), col);
                                return i === header
                                    ? <th key={col.key} scope="row" className={cx(className, 'font-medium')}>{text}</th>
                                    : <td key={col.key} className={className}>{text}</td>;
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
