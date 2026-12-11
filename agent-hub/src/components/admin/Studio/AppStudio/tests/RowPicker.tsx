/**
 * "Start from a row of the app" in a test's form: pick a table and one of its rows, and the run
 * starts with that row as its item (the row a button in a list or a detail screen hands the
 * action): its id and the table's own fields, never the system columns. The values are stored in
 * the test, which says so under the picker. The rows are read only when the person opens it, and
 * a few words narrow them. The api is injectable (tests).
 */
import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { apiJson } from '@/api/typedRequest';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { listRecords } from '../tables/recordsApi';

interface PickTable { id: string; key?: string; name?: string; fields?: Array<{ key?: string }> }
export type PickRow = Record<string, unknown>;

export interface RowsApi {
    tables(appId: string): Promise<PickTable[]>;
    rows(appId: string, tableId: string): Promise<PickRow[]>;
}

const rowsApi: RowsApi = {
    tables: async (appId) => {
        const body = await apiJson<'GET /api/studio-apps/{id}/data/tables', { tables?: PickTable[] }>('GET /api/studio-apps/{id}/data/tables', { params: { id: appId } });
        return Array.isArray(body?.tables) ? body.tables : [];
    },
    rows: async (appId, tableId) => (await listRecords(appId, tableId, { limit: ROWS_OFFERED })).records as PickRow[],
};

/** How many rows of a table the picker reads; the words field narrows them. */
const ROWS_OFFERED = 200;
const LABEL = 'text-xs font-medium text-[var(--ui-text-muted)]';
const SYSTEM = new Set(['id', 'created_at', 'updated_at', 'created_by', 'updated_by']);

/** A row by the first words it holds, never by its id alone. */
function rowWords(row: PickRow): string {
    const words = Object.entries(row)
        .filter(([k, v]) => !SYSTEM.has(k) && (typeof v === 'string' || typeof v === 'number') && String(v).trim())
        .slice(0, 2)
        .map(([, v]) => String(v));
    return words.length ? words.join(' · ') : String(row.id ?? '');
}

/** The keys of a table's own fields, for the item a picked row becomes (./specForm.ts withItem). */
function fieldKeysOf(table: PickTable | undefined): string[] | undefined {
    if (!Array.isArray(table?.fields)) return undefined;
    return table.fields.map((f) => f?.key).filter((k): k is string => typeof k === 'string' && k !== '');
}

/** The rows whose words hold every word of `query` (any case); all rows for an empty query. */
export function rowsMatching(rows: PickRow[], query: string): Array<{ row: PickRow; index: number }> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const all = rows.map((row, index) => ({ row, index }));
    if (!words.length) return all;
    return all.filter(({ row }) => {
        const text = Object.values(row).filter((v) => typeof v === 'string' || typeof v === 'number').join(' ').toLowerCase();
        return words.every((w) => text.includes(w));
    });
}

/** The row to start from, among the rows the words leave. */
function RowSelect({ value, onChange, disabled, empty, shown }: {
    value: string; onChange: (v: string) => void; disabled?: boolean; empty: boolean; shown: Array<{ row: PickRow; index: number }>;
}) {
    const { t } = useTranslation();
    const id = useId();
    return (
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{t('studio_tests.pick_row_label', 'Row')}</label>
            <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                <option value="">{empty ? t('studio_tests.pick_no_rows', 'This table has no rows yet') : t('studio_tests.pick_row_choose', 'Choose a row')}</option>
                {shown.map(({ row, index }) => <option key={String(row.id ?? index)} value={String(index)}>{rowWords(row)}</option>)}
            </Select>
        </div>
    );
}

export function RowPicker({ appId, onPick, disabled, api = rowsApi }: { appId: string; onPick: (row: PickRow, fields?: string[]) => void; disabled?: boolean; api?: RowsApi }) {
    const { t } = useTranslation();
    const { client, attached } = useOptionalQueryClient();
    const [open, setOpen] = useState(false);
    const [tableId, setTableId] = useState('');
    const [rowIndex, setRowIndex] = useState('');
    const [query, setQuery] = useState('');
    const tableField = useId();
    const storedNote = useId();
    const tables = useQuery({ queryKey: ['studio-test-pick-tables', appId], queryFn: () => api.tables(appId), enabled: attached && open && !!appId, retry: false }, client);
    const rows = useQuery({ queryKey: ['studio-test-pick-rows', appId, tableId], queryFn: () => api.rows(appId, tableId), enabled: attached && open && !!tableId, retry: false }, client);
    const list = useMemo(() => rows.data ?? [], [rows.data]);
    const shown = useMemo(() => rowsMatching(list, query), [list, query]);
    const picked = rowIndex === '' ? null : list[Number(rowIndex)] ?? null;
    const table = (tables.data ?? []).find((tb) => tb.id === tableId);
    return (
        <details className="text-xs" data-testid="spec-row-picker" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary className="cursor-pointer select-none text-[var(--accent-primary)]">{t('studio_tests.pick_row', 'Start from a row of the app')}</summary>
            <div className="mt-2 flex flex-wrap items-end gap-2">
                <div className="flex flex-col gap-1">
                    <label htmlFor={tableField} className={LABEL}>{t('studio_tests.pick_table', 'Table')}</label>
                    <Select id={tableField} value={tableId} disabled={disabled} onChange={(e) => { setTableId(e.target.value); setRowIndex(''); setQuery(''); }}>
                        <option value="">{t('studio_tests.pick_table_choose', 'Choose a table')}</option>
                        {(tables.data ?? []).map((tb) => <option key={tb.id} value={tb.id}>{tb.name || tb.key || tb.id}</option>)}
                    </Select>
                </div>
                {list.length > 10 ? (
                    <TextField
                        aria-label={t('studio_tests.pick_search', 'Find a row')} placeholder={t('studio_tests.pick_search', 'Find a row')}
                        value={query} disabled={disabled} onChange={(e) => { setQuery(e.target.value); setRowIndex(''); }}
                    />
                ) : null}
                <RowSelect value={rowIndex} onChange={setRowIndex} disabled={disabled || !tableId} empty={!!tableId && rows.isSuccess && !list.length} shown={shown} />
                <Button size="sm" disabled={disabled || !picked} aria-describedby={storedNote} onClick={() => { if (picked) onPick(picked, fieldKeysOf(table)); }}>{t('studio_tests.pick_use', 'Use this row')}</Button>
            </div>
            <p id={storedNote} className="mt-1 text-[var(--ui-text-muted)]" data-testid="spec-row-stored">
                {t('studio_tests.pick_stored', 'The values of this row are stored in the test. They stay in this app: an export, a template or a Solution leaves them out.')}
            </p>
        </details>
    );
}
