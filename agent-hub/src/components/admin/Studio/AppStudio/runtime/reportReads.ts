import { useUiQueryScope } from './uiState';
import { useQuery } from '@tanstack/react-query';
import { NOT_BATCHED, queueRead, unwrapReadResult } from '@/api/dataBatchClient';
import { useDataContext } from './DataContext';
import { stableStringify } from './resolveBinding.helpers';
import type { ContextClause } from './reportClauses';

/**
 * The two reads a report screen adds to its numbers (server/appStudio/measureReport.mts), sent
 * through the same batch as the screen's own reads, so a public page uses its own route:
 *
 *   measureValues  the values a dimension filter lists
 *   measureRows    the rows behind one number
 *   measureMatrix  a matrix: measures with fields down the side and across the top
 */

/** The answer of a values read. */
export interface ValuesAnswer { values: unknown[]; truncated: boolean; asOf?: string }

/** A column of the rows behind a number. */
export interface RowColumn { key: string; type: 'number' | 'date' | 'bool' | 'text'; label: string; withTime?: boolean }

/** The answer of a rows read. */
export interface RowsAnswer { columns: RowColumn[]; rows: Record<string, unknown>[]; total: number; truncated: boolean; asOf?: string; contextSkipped?: string[]; offset?: number; timeZone?: string }

/** One cell or total of a matrix: the value of each measure column, by the column's key. */
export type MatrixValues = Record<string, unknown>;
export interface MatrixSplit { key: string; name: string; level?: string }
export interface MatrixMeasure { key: string; name?: string; format?: unknown; show?: string }
/** The answer of a matrix read (server/appStudio/measureMatrix.mts). */
export interface MatrixAnswer {
    kind: 'matrix';
    rowFields: MatrixSplit[]; columnFields: MatrixSplit[]; measures: MatrixMeasure[];
    columns: Array<{ key: string; at: unknown[] }>;
    rows: Array<{ key: string; at: unknown[]; cells: Record<string, MatrixValues>; total?: MatrixValues }>;
    subtotals: Array<{ level: number; at: unknown[]; cells: Record<string, MatrixValues>; total?: MatrixValues }>;
    columnTotals?: Record<string, MatrixValues>;
    grand?: MatrixValues;
    cellCount: number; asOf?: string; omitted?: string[]; contextSkipped?: string[];
}
export type MatrixRead = {
    kind: 'measureMatrix'; measures: unknown[]; rows: unknown[]; columns: unknown[]; totals?: boolean; subtotals?: boolean; context?: ContextClause[];
};

export type ValuesRead = { kind: 'measureValues'; measure: string; path: string; search?: string; context?: ContextClause[] };
export type RowsRead = {
    kind: 'measureRows'; measure: string; pageSize?: number; offset?: number; by?: unknown; at?: Record<string, unknown>; filters?: unknown; context?: ContextClause[]; range?: unknown;
};

/** One read of the report, cached like the screen's own reads; null while `read` is null. */
export function useReportRead<T>(read: ValuesRead | RowsRead | MatrixRead | null) {
    const { appId } = useDataContext();
    const visit = useUiQueryScope();
    const key = read ? stableStringify(read) : null;
    return useQuery<T, Error>({
        queryKey: ['studio-app-data', appId, 'report', key, ...visit],
        enabled: !!read && !!appId,
        staleTime: 30_000,
        queryFn: async () => {
            const answer = await queueRead(appId, { id: `report:${key}`, ...read });
            if (answer === NOT_BATCHED) throw Object.assign(new Error('This list cannot be read here'), { status: 501 });
            return unwrapReadResult(answer.result, undefined) as T;
        },
    });
}
