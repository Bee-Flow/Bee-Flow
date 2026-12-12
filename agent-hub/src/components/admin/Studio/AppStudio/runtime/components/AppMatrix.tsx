import { Fragment, useMemo, type ReactNode } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { makeValueFormatter } from '../chartPalette';
import { measureFormatOptions } from '../measureBinding';
import { contextFor, type ReportFilter } from '../reportClauses';
import { useReportRead, type MatrixAnswer, type MatrixMeasure, type MatrixRead, type MatrixSplit, type MatrixValues } from '../reportReads';
import { useRuntime } from '../RuntimeContext';
import { EM_DASH, EmptyText, ErrorText, SkeletonLines } from '../uiBits';
import type { NodeProps } from './appNode.types';
import ExportMenu from './ExportMenu';
import { percentCellText, periodCellText } from './periodCell';

/**
 * App Studio runtime: the matrix of a pivot that reads measures (`matrixMeasures`). The server lays
 * the numbers out (server/appStudio/measureMatrix.mts): every cell and every total is a measure
 * read under this viewer's own access, subtotals and totals are the measure over the rows they
 * cover, and a matrix with more cells than the installation draws is refused with a sentence
 * instead of being drawn in part. This component only writes what the server answered, in the
 * person's language.
 */

interface MatrixProps {
    matrixMeasures?: string[];
    matrixRows?: Array<Record<string, unknown>>;
    matrixColumns?: Array<Record<string, unknown>>;
    showTotals?: boolean;
    subtotals?: boolean;
    exportable?: boolean;
    emptyText?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a split's value reads as: a period in words, anything else as it came. */
function splitText(value: unknown, field: MatrixSplit | undefined, locale: string | undefined, t: TranslateFn): string {
    if (value === null || value === undefined || value === '') return EM_DASH;
    return periodCellText(value, undefined, field?.level, locale, t) ?? String(value);
}

type Say = (n: unknown, m: MatrixMeasure) => string;

/** The writer of a measure's numbers: a share as a percentage, a measure's own format, else a plain number. */
function numberWriter(locale: string | undefined): Say {
    const cache = new Map<string, (v: unknown) => string>();
    return (value, m) => {
        if (value === null || value === undefined || value === '') return EM_DASH;
        const pct = percentCellText(value, undefined, m.show === 'share' || m.show === 'changePct', locale);
        if (pct !== null) return pct;
        const format = isObj(m.format) ? m.format : null;
        const style = format && typeof format.style === 'string' ? format.style : 'number';
        const key = JSON.stringify(format ?? {});
        let fn = cache.get(key);
        if (!fn) {
            fn = makeValueFormatter(style === 'currency' ? 'currency' : style === 'percent' ? 'percent' : 'number', { app: { language: locale }, options: measureFormatOptions(format) });
            cache.set(key, fn);
        }
        return fn(value);
    };
}

interface Layout { data: MatrixAnswer; say: Say; locale: string | undefined; t: TranslateFn }

/** The cells of one row: a column per (column, measure), then the totals. */
function Cells({ cells, total, layout, strong }: { cells: Record<string, MatrixValues> | undefined; total: MatrixValues | undefined; layout: Layout; strong?: boolean }) {
    const { data, say } = layout;
    const cls = `px-2.5 py-1.5 border-b [border-color:var(--border-default)]! text-right tabular-nums bfa-pivot__cell${strong ? ' font-semibold' : ''}`;
    return (
        <>
            {data.columns.map((c) => data.measures.map((m) => (
                <td key={`${c.key}:${m.key}`} className={cls}>{say(cells?.[c.key]?.[m.key], m)}</td>
            )))}
            {total ? data.measures.map((m) => <td key={`total:${m.key}`} className={`${cls} font-semibold`}>{say(total[m.key], m)}</td>) : null}
        </>
    );
}

function Head({ layout }: { layout: Layout }) {
    const { data, locale, t } = layout;
    const withColumns = data.columnFields.length > 0;
    const several = data.measures.length > 1;
    const hasTotal = data.rows.some((r) => r.total !== undefined);
    const th = 'px-2.5 py-1.5 border-b [border-color:var(--border-default)]! text-left font-medium text-[var(--text-secondary)] bfa-pivot__head';
    const colText = (at: unknown[]) => at.map((v, i) => splitText(v, data.columnFields[i], locale, t)).join(' / ');
    return (
        <thead>
            <tr>
                {data.rowFields.map((f) => <th key={f.key} scope="col" rowSpan={withColumns && several ? 2 : 1} className={th}>{f.name}</th>)}
                {withColumns
                    ? data.columns.map((c) => <th key={c.key} scope="colgroup" colSpan={data.measures.length} className={`${th} text-right`}>{colText(c.at)}</th>)
                    : data.measures.map((m) => <th key={m.key} scope="col" className={`${th} text-right`}>{m.name ?? m.key}</th>)}
                {hasTotal ? <th scope="colgroup" colSpan={data.measures.length} className={`${th} text-right`}>{t('studio_reports.matrix.total', 'Total')}</th> : null}
            </tr>
            {withColumns && several ? (
                <tr>
                    {data.columns.map((c) => data.measures.map((m) => <th key={`${c.key}:${m.key}`} scope="col" className={`${th} text-right font-normal`}>{m.name ?? m.key}</th>))}
                    {hasTotal ? data.measures.map((m) => <th key={`total:${m.key}`} scope="col" className={`${th} text-right font-normal`}>{m.name ?? m.key}</th>) : null}
                </tr>
            ) : null}
        </thead>
    );
}

function Body({ layout }: { layout: Layout }) {
    const { data, locale, t } = layout;
    const stub = 'px-2.5 py-1.5 border-b [border-color:var(--border-default)]! text-left font-medium [color:var(--text-primary)]! bfa-pivot__rowhead';
    const rowAt = (at: unknown[]) => at.map((v, i) => <th key={i} scope="row" className={stub}>{splitText(v, data.rowFields[i], locale, t)}</th>);
    const closing = (at: unknown[], next: unknown[] | undefined) => data.subtotals
        .filter((s) => s.at.every((v, i) => v === at[i]) && !(next && s.at.every((v, i) => v === next[i])))
        .sort((a, b) => b.level - a.level);
    return (
        <tbody>
            {data.rows.map((row, i) => (
                <Fragment key={row.key}>
                    <tr className="bfa-pivot__row">{rowAt(row.at)}<Cells cells={row.cells} total={row.total} layout={layout} /></tr>
                    {closing(row.at, data.rows[i + 1]?.at).map((sub) => (
                        <tr key={`sub:${sub.level}:${JSON.stringify(sub.at)}`} className="bfa-pivot__row bfa-pivot__total">
                            <th scope="row" colSpan={data.rowFields.length} className={`${stub} font-semibold`}>
                                {`${sub.at.map((v, j) => splitText(v, data.rowFields[j], locale, t)).join(' / ')} · ${t('studio_reports.matrix.subtotal', 'Subtotal')}`}
                            </th>
                            <Cells cells={sub.cells} total={sub.total} layout={layout} strong />
                        </tr>
                    ))}
                </Fragment>
            ))}
            {data.columnTotals && data.grand ? (
                <tr className="bfa-pivot__row bfa-pivot__total">
                    <th scope="row" colSpan={Math.max(1, data.rowFields.length)} className={`${stub} font-semibold`}>{t('studio_reports.matrix.total', 'Total')}</th>
                    <Cells cells={data.columnTotals} total={data.rows.some((r) => r.total !== undefined) ? data.grand : undefined} layout={layout} strong />
                </tr>
            ) : null}
        </tbody>
    );
}

/** The read of this matrix: its layout and the filters of the screen it follows (the same ones every other visual of the screen follows). */
function useMatrixRead(node: NodeProps<MatrixProps>['node']): MatrixRead {
    const { scope } = useRuntime();
    const props = node.props || {};
    const screenId = isObj(scope?.screen) && typeof scope.screen.id === 'string' ? scope.screen.id : null;
    const uiFilters = isObj(scope?.ui) && isObj(scope.ui.filters) && screenId && isObj(scope.ui.filters[screenId]) ? scope.ui.filters[screenId] as Record<string, ReportFilter> : null;
    const context = useMemo(() => contextFor(uiFilters, node.id), [uiFilters, node.id]);
    return useMemo(() => ({
        kind: 'measureMatrix', measures: props.matrixMeasures ?? [], rows: props.matrixRows ?? [], columns: props.matrixColumns ?? [],
        totals: props.showTotals !== false, subtotals: props.subtotals === true, ...(context.length ? { context } : {}),
    }), [props.matrixMeasures, props.matrixRows, props.matrixColumns, props.showTotals, props.subtotals, context]);
}

/** What stands in the place of the table while there is none: loading, a refusal, nothing to show. */
function stateOf(answer: ReturnType<typeof useReportRead<MatrixAnswer>>, empty: string | undefined, t: TranslateFn): ReactNode | null {
    if (answer.isLoading) return <SkeletonLines lines={5} />;
    if (answer.isError) {
        const code = (answer.error as { code?: string } | null)?.code ?? null;
        // The server's sentence names the numbers; the screen says it in the person's language.
        if (code === 'matrix_too_large') return <EmptyText text={t('studio_reports.matrix.too_large', 'This matrix is too large to show. Narrow it with a filter or use fewer fields.')} />;
        return <ErrorText error={answer.error} errorCode={code} />;
    }
    if (!answer.data || answer.data.rows.length === 0) return <EmptyText text={empty || t('studio_reports.matrix.empty', 'Nothing to show for these filters.')} />;
    return null;
}

export default function AppMatrix({ node }: NodeProps<MatrixProps>) {
    const { t, locale } = useTranslation();
    const props = node.props || {};
    const read = useMatrixRead(node);
    const answer = useReportRead<MatrixAnswer>(read);
    const say = useMemo(() => numberWriter(locale || undefined), [locale]);
    const state = stateOf(answer, props.emptyText, t);
    if (state || !answer.data) return state;
    const layout: Layout = { data: answer.data, say, locale: locale || undefined, t };
    return (
        <div className="flex min-w-0 flex-col gap-1.5" data-app-matrix="">
            {props.exportable ? <div className="flex justify-end"><ExportMenu nodeId={node.id} read={read} name={t('studio_reports.matrix.file_name', 'Matrix')} /></div> : null}
            <div className="min-w-0 overflow-auto">
                <table className="w-full border-collapse text-sm bfa-pivot__table"><Head layout={layout} /><Body layout={layout} /></table>
            </div>
        </div>
    );
}
