import { useVirtualizer } from '@tanstack/react-virtual';
import React, { lazy, Suspense, useMemo, useRef } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { makeValueFormatter } from '../chartPalette';
import { resolveBinding } from '../resolveBinding';
import { useRuntime } from '../RuntimeContext';
import type { BindingInput } from '../resolveBinding.types';
import type { NodeProps } from './appNode.types';
import { EM_DASH, EmptyText, ErrorText, SkeletonLines, useStickyBinding } from '../uiBits';

/** App Studio runtime — 'pivot'. Spec: server/appStudio/componentSpecs.js. */

const VIRTUALIZE_THRESHOLD = 50;
const MAX_COL_GROUPS = 60; // abuse guard: a runaway column dimension
const SEP = '\u0000';

type PivotRow = Record<string, unknown>;

interface PivotDim {
    key: string;
    label?: string;
}

interface PivotValueDef {
    key: string;
    agg: string;
    label: string;
    format: string;
}

interface RowGroup {
    key: string;
    values: string[];
    rows: PivotRow[];
    byCol: Map<string, PivotRow[]>;
}

interface PivotProps {
    source?: BindingInput;
    rows?: PivotDim[];
    columns?: PivotDim[];
    values?: PivotValueDef[];
    showTotals?: boolean;
    emptyText?: string;
    /** A matrix on measures (read by the server): the measure keys, the fields down the side and across the top. */
    matrixMeasures?: string[];
    matrixRows?: Array<Record<string, unknown>>;
    matrixColumns?: Array<Record<string, unknown>>;
    subtotals?: boolean;
    exportable?: boolean;
}

// The matrix and its export are loaded when a screen holds one: most pivots read rows of a table.
const AppMatrix = lazy(() => import('./AppMatrix'));

const disp = (v: unknown) => (v == null || v === '' ? EM_DASH : String(v));

/** Aggregate an array of raw cell values by the value field's agg function. */
function aggregate(values: unknown[], agg: string) {
    if (agg === 'count') return values.length;
    const nums = values.map(Number).filter(Number.isFinite);
    if (agg === 'min') return nums.length ? Math.min(...nums) : null;
    if (agg === 'max') return nums.length ? Math.max(...nums) : null;
    const total = nums.reduce((a, b) => a + b, 0);
    if (agg === 'avg') return nums.length ? total / nums.length : null;
    return total; // sum (default)
}

function formatCell(value: number | null, format: string, fmt: ReturnType<typeof makeValueFormatter>) {
    if (value == null) return EM_DASH;
    if (format === 'date') {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString();
    }
    return fmt(value);
}

/**
 * One pass over the source bins every row into its row group AND its column
 * bucket, so a cell is a map lookup. Columns are sorted and capped at
 * MAX_COL_GROUPS; `hiddenCols` says how many the cap dropped.
 */
export function buildPivotModel(source: unknown, rowDims: PivotDim[], colDims: PivotDim[]) {
    const src: PivotRow[] = (Array.isArray(source) ? source : []).filter((r) => r && typeof r === 'object');

    const rowGroups: RowGroup[] = [];
    const rowIndex = new Map<string, RowGroup>();
    const colGroups: { key: string; values: string[] }[] = [];
    const colIndex = new Map<string, boolean>();
    const allByCol = new Map<string, PivotRow[]>();
    for (const r of src) {
        const vals = rowDims.map((d) => disp(r[d.key]));
        const key = vals.join(SEP);
        let g = rowIndex.get(key);
        if (!g) { g = { key, values: vals, rows: [], byCol: new Map() }; rowIndex.set(key, g); rowGroups.push(g); }
        g.rows.push(r);

        if (!colDims.length) continue;
        const colVals = colDims.map((d) => disp(r[d.key]));
        const colKey = colVals.join(SEP);
        if (!colIndex.has(colKey)) { colIndex.set(colKey, true); colGroups.push({ key: colKey, values: colVals }); }
        if (!g.byCol.has(colKey)) g.byCol.set(colKey, []);
        g.byCol.get(colKey)?.push(r);
        if (!allByCol.has(colKey)) allByCol.set(colKey, []);
        allByCol.get(colKey)?.push(r);
    }
    colGroups.sort((a, b) => a.key.localeCompare(b.key));

    // How many the cap dropped, so the table can SAY so: row and grand
    // totals aggregate over every row, and on a wide pivot that made the
    // Total disagree with the sum of the visible columns for no stated
    // reason.
    const hiddenCols = Math.max(0, colGroups.length - MAX_COL_GROUPS);
    return { rowGroups, colGroups: colGroups.slice(0, MAX_COL_GROUPS), allRows: src, allByCol, hiddenCols };
}

/** A pivot over rows (the client lays it out), or, with `matrixMeasures`, a matrix the server lays out from measures. */
export default function AppPivot(props: NodeProps<PivotProps>) {
    const measures = props.node.props?.matrixMeasures;
    if (Array.isArray(measures) && measures.length > 0) {
        return <Suspense fallback={<SkeletonLines lines={5} />}><AppMatrix {...props} /></Suspense>;
    }
    return <RowsPivot {...props} />;
}

function RowsPivot({ node }: NodeProps<PivotProps>) {
    const { t } = useTranslation();
    const { actionState, dataState, scope } = useRuntime();
    const props = node.props || {};
    const {
        rows: rowDimsRaw = [], columns: colDimsRaw = [], values: valuesRaw = [],
        showTotals = true, emptyText = t('studio_apps_runtime.ui.nothing_to_show', 'Nothing to show yet.'),
    } = props;

    const { value: source, isLoading, error, errorCode } = useStickyBinding(
        resolveBinding(props.source, { actionState, dataState, scope }),
    );

    // Identity-stable so the model below actually memoizes: the raw prop arrays
    // are stable, the filtered copies would be new objects on every render.
    const rowDims = useMemo(
        () => (Array.isArray(rowDimsRaw) ? rowDimsRaw : []).filter((d) => d && d.key),
        [rowDimsRaw],
    );
    const colDims = useMemo(
        () => (Array.isArray(colDimsRaw) ? colDimsRaw : []).filter((d) => d && d.key),
        [colDimsRaw],
    );
    // No value fields configured → an implicit COUNT so the pivot is never blank.
    const valDefs = (Array.isArray(valuesRaw) ? valuesRaw : []).filter((v) => v && v.key);
    const values = valDefs.length ? valDefs : [{ key: '__count', agg: 'count', label: t('studio_apps_runtime.pivot.count', 'Count'), format: 'number' }];

    // One pass over the source bins every row into its row group AND its column
    // bucket, so a cell is a map lookup. Re-deriving the bucket per cell makes
    // the render quadratic in (rows × columns).
    const model = useMemo(() => buildPivotModel(source, rowDims, colDims), [source, rowDims, colDims]);

    const { rowGroups, colGroups, allRows, allByCol, hiddenCols } = model;

    const cellFor = (group: RowGroup, colGroup: { key: string; values: string[]; } | null, valDef: { key: string; agg: string; label: string; format: string }) => {
        const rows = colGroup ? (group.byCol.get(colGroup.key) || []) : group.rows;
        const raw = rows.map((r) => r[valDef.key]);
        return aggregate(raw, valDef.agg || 'sum');
    };

    const virtualize = rowGroups.length > VIRTUALIZE_THRESHOLD;
    const scrollRef = useRef<HTMLDivElement>(null);
    const virtualizer = useVirtualizer({
        count: rowGroups.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => 36,
        overscan: 8,
        enabled: virtualize,
    });

    if (error) return <ErrorText error={error} errorCode={errorCode} />;

    if (isLoading) return <SkeletonLines lines={5} />;
    if (rowGroups.length === 0) return <EmptyText text={emptyText} />;

    const size = node.style?.size || 'md';
    const cellPad = size === 'sm' ? 'px-2 py-1' : 'px-2.5 py-1.5';
    const multiValue = values.length > 1;
    const hasCols = colGroups.length > 0;
    // Leaf columns = (each colGroup × each value) [+ a Total group when showTotals]
    const colLeafCount = hasCols
        ? colGroups.length * values.length + (showTotals ? values.length : 0)
        : values.length;
    // With no row dimension the head/body/total rows still open with ONE stub
    // cell — drop it from any of the three and every value shifts a column.
    const stubCols = Math.max(1, rowDims.length);
    const totalCols = stubCols + colLeafCount;

    const valueFmt = (valDef: PivotValueDef) => makeValueFormatter(valDef.format || 'number');

    const numTd = (value: number | null, valDef: PivotValueDef, extra: { background: string; fontWeight: number; } | { fontWeight: number; } | {} = {}) => (
        <td
            className={`${cellPad} border-b text-right tabular-nums bfa-pivot__cell`}
            style={{ borderColor: 'var(--border-default)', ...extra }}
        >
            {formatCell(value, valDef.format, valueFmt(valDef))}
        </td>
    );

    const renderRow = (group: RowGroup) => {
        const totalsPerVal = values.map((v) => aggregate(group.rows.map((r) => r[v.key]), v.agg || 'sum'));
        return (
            <tr key={group.key} className="bfa-pivot__row">
                {rowDims.map((d, i) => (
                    <th
                        key={d.key}
                        scope="row"
                        className={`${cellPad} border-b text-left font-medium [color:var(--text-primary)]! [border-color:var(--border-default)]! bfa-pivot__rowhead`}
                    >
                        {group.values[i]}
                    </th>
                ))}
                {rowDims.length === 0 ? (
                    <th scope="row" className={`${cellPad} border-b [border-color:var(--border-default)]!`} />
                ) : null}
                {hasCols
                    ? colGroups.map((cg) => values.map((v) => (
                        <React.Fragment key={`${cg.key}:${v.key}`}>{numTd(cellFor(group, cg, v), v)}</React.Fragment>
                    )))
                    : values.map((v) => (
                        <React.Fragment key={v.key}>{numTd(cellFor(group, null, v), v)}</React.Fragment>
                    ))}
                {hasCols && showTotals
                    ? values.map((v, i) => (
                        <React.Fragment key={`total:${v.key}`}>
                            {numTd(totalsPerVal[i], v, { background: 'var(--bg-tertiary)', fontWeight: 600 })}
                        </React.Fragment>
                    ))
                    : null}
            </tr>
        );
    };

    // Grand totals row (per leaf column) when totals are on.
    const grandTotalRow = () => {
        const all = allRows;
        return (
            <tr className="[background:var(--bg-tertiary)] bfa-pivot__total">
                <th
                    scope="row"
                    colSpan={stubCols}
                    className={`${cellPad} border-b text-left font-semibold [color:var(--text-primary)]! [border-color:var(--border-default)]!`}
                >
                    {t('studio_apps_runtime.pivot.total', 'Total')}
                </th>
                {hasCols
                    ? colGroups.map((cg) => values.map((v) => {
                        const rows = allByCol.get(cg.key) || [];
                        return (
                            <React.Fragment key={`gt:${cg.key}:${v.key}`}>
                                {numTd(aggregate(rows.map((r) => r[v.key]), v.agg || 'sum'), v, { fontWeight: 600 })}
                            </React.Fragment>
                        );
                    }))
                    : values.map((v) => (
                        <React.Fragment key={`gt:${v.key}`}>
                            {numTd(aggregate(all.map((r) => r[v.key]), v.agg || 'sum'), v, { fontWeight: 600 })}
                        </React.Fragment>
                    ))}
                {hasCols && showTotals
                    ? values.map((v) => (
                        <React.Fragment key={`gtsum:${v.key}`}>
                            {numTd(aggregate(all.map((r) => r[v.key]), v.agg || 'sum'), v, { fontWeight: 700 })}
                        </React.Fragment>
                    ))
                    : null}
            </tr>
        );
    };

    const virtualItems = virtualize ? virtualizer.getVirtualItems() : null;
    const padTop = virtualItems && virtualItems.length ? virtualItems[0].start : 0;
    const padBottom = virtualItems && virtualItems.length
        ? virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end : 0;

    const table = (
        <table className={`w-full ${size === 'sm' ? 'text-xs' : 'text-sm'} bfa-pivot__table`}>
            <PivotHead t={t} rowDims={rowDims} colGroups={colGroups} values={values} hasCols={hasCols} multiValue={multiValue} showTotals={showTotals} cellPad={cellPad} />
            <tbody>
                {virtualize ? (
                    <>
                        {padTop > 0 ? <tr aria-hidden="true" style={{ height: padTop }}><td colSpan={totalCols} /></tr> : null}
                        {virtualItems?.map((vi) => renderRow(rowGroups[vi.index]))}
                        {padBottom > 0 ? <tr aria-hidden="true" style={{ height: padBottom }}><td colSpan={totalCols} /></tr> : null}
                    </>
                ) : (
                    rowGroups.map((g) => renderRow(g))
                )}
                {showTotals ? grandTotalRow() : null}
            </tbody>
        </table>
    );

    return (
        <div
            ref={scrollRef}
            className="w-full overflow-auto app-scroll-edges bfa-pivot__root"
            style={virtualize ? { maxHeight: 360 } : undefined}
            data-app-pivot="true"
        >
            {table}
            {hiddenCols > 0 ? (
                <p
                    className="px-1 pt-1.5 text-xs text-[var(--text-secondary)] bfa-pivot__footer"
                    data-app-pivot-truncated={hiddenCols}
                >
                    {hiddenCols === 1
                        ? t('studio_apps_runtime.pivot.hidden_one', '{n} more column is not shown — the totals still count it.', { n: hiddenCols })
                        : t('studio_apps_runtime.pivot.hidden_many', '{n} more columns are not shown — the totals still count them.', { n: hiddenCols })}
                </p>
            ) : null}
        </div>
    );
}

interface PivotHeadProps {
    t: TranslateFn;
    rowDims: PivotDim[];
    colGroups: { key: string; values: string[] }[];
    values: PivotValueDef[];
    hasCols: boolean;
    multiValue: boolean;
    showTotals: boolean;
    cellPad: string;
}

/** The header: row-dimension labels, one group per column bucket (with a value row under it when there are several values), and Total. */
function PivotHead({ t, rowDims, colGroups, values, hasCols, multiValue, showTotals, cellPad }: PivotHeadProps) {
    const headStyle = { color: 'var(--text-secondary)', borderColor: 'var(--border-default)' };
    return (
        <thead className="bfa-pivot__header">
            <tr>
                {rowDims.map((d) => (
                    <th
                        key={d.key}
                        scope="col"
                        rowSpan={hasCols && multiValue ? 2 : 1}
                        className={`${cellPad} border-b text-left font-medium`}
                        style={headStyle}
                    >
                        {d.label || d.key}
                    </th>
                ))}
                {rowDims.length === 0 ? (
                    <th scope="col" rowSpan={hasCols && multiValue ? 2 : 1} className={`${cellPad} border-b`} style={headStyle} />
                ) : null}
                {hasCols
                    ? colGroups.map((cg) => (
                        <th
                            key={cg.key}
                            scope="col"
                            colSpan={values.length}
                            className={`${cellPad} border-b text-center font-medium`}
                            style={headStyle}
                        >
                            {cg.values.join(' / ')}
                        </th>
                    ))
                    : values.map((v) => (
                        <th key={v.key} scope="col" className={`${cellPad} border-b text-right font-medium`} style={headStyle}>
                            {v.label || v.key}
                        </th>
                    ))}
                {hasCols && showTotals ? (
                    <th
                        scope="col"
                        colSpan={values.length}
                        className={`${cellPad} border-b text-center font-semibold`}
                        style={{ ...headStyle, background: 'var(--bg-tertiary)' }}
                    >
                        {t('studio_apps_runtime.pivot.total', 'Total')}
                    </th>
                ) : null}
            </tr>
            {hasCols && multiValue ? (
                <tr>
                    {colGroups.map((cg) => values.map((v) => (
                        <th key={`${cg.key}:${v.key}`} scope="col" className={`${cellPad} border-b text-right font-medium`} style={headStyle}>
                            {v.label || v.key}
                        </th>
                    )))}
                    {showTotals ? values.map((v) => (
                        <th key={`th:${v.key}`} scope="col" className={`${cellPad} border-b text-right font-medium`} style={{ ...headStyle, background: 'var(--bg-tertiary)' }}>
                            {v.label || v.key}
                        </th>
                    )) : null}
                </tr>
            ) : null}
        </thead>
    );
}
