import { INPUT_CLS } from '../kit';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import FilterRowsEditor from '@/components/admin/Studio/AppStudio/bi/FilterRowsEditor';
import useAppTables, { fieldsForTable } from '@/components/admin/Studio/AppStudio/bi/useAppTables';
import type { BindingDraft, TableBindingProps } from '../BindingField.types';
import { SortLevels } from './SortLevels';
import { PickValueField } from './AggregateBinding';
import { MatchMode, SearchOption } from './ReadOptions';
import { RelatedFields } from './RelatedFields';
import { relationFilterFields } from '@/components/admin/Studio/AppStudio/bi/relationRead';

/**
 * How many rows the binding reads: a limit, or a single row (`record`). A plain read (a code
 * component's query) has the limit only.
 */
function RowCount({ binding, onChange, disabled, plainRead, paged }: Pick<TableBindingProps, 'binding' | 'onChange' | 'disabled' | 'plainRead' | 'paged'>) {
    const { t } = useTranslation();
    const isSingle = binding.kind === 'record';
    const pageLabel = t('studio_apps_step_page.limit', 'Rows per page (1–200)');
    return (
        <div className="flex items-center gap-2">
            {paged ? <span className="text-xs text-[var(--text-secondary)]">{pageLabel}</span> : null}
            {plainRead || paged ? null : (
                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <input
                        type="checkbox"
                        checked={isSingle}
                        onChange={(e) => onChange({ ...binding, kind: e.target.checked ? 'record' : 'records' })}
                        disabled={disabled}
                        className="accent-[var(--accent-primary)]"
                    />
                    {t('studio_apps_panels.binding.single_row', 'Single row')}
                </label>
            )}
            {!isSingle ? (
                <input
                    type="number"
                    className={`${INPUT_CLS} flex-1`}
                    value={binding.limit ?? ''}
                    min={1}
                    max={paged ? 200 : undefined}
                    onChange={(e) => {
                        const n = Number(e.target.value);
                        const limit = Math.max(1, Math.round(n));
                        onChange({ ...binding, limit: e.target.value === '' || !Number.isFinite(n) ? undefined : paged ? Math.min(limit, 200) : limit });
                    }}
                    placeholder={t('studio_apps_panels.binding.row_limit_placeholder', 'Row limit (optional)')}
                    disabled={disabled}
                    aria-label={paged ? pageLabel : t('studio_apps_panels.binding.row_limit', 'Row limit')}
                />
            ) : null}
        </div>
    );
}

/** What the picker says instead of offering tables: no app open, still loading, no table (or none that fits). */
function tablesNotice(t: TranslateFn, { appId, isLoading, offered, all, noneFit }: { appId: string | null; isLoading: boolean; offered: number; all: number; noneFit?: string }): string | null {
    if (!appId) return t('studio_apps_panels.binding.open_app_use_table', 'Open the app to use one of its tables.');
    if (isLoading) return t('studio_apps_panels.binding.loading_tables', 'Loading tables…');
    if (offered) return null;
    return all && noneFit ? noneFit : t('studio_apps_panels.binding.no_tables', 'This app has no data tables yet. Add one in the data model first.');
}

/** The tables offered: those `offerTable` allows (every table without it), and the binding's own. */
function offeredTables<T extends { id: string }>(all: T[], offerTable: ((table: T) => boolean) | undefined, tableId: unknown): T[] {
    return offerTable ? all.filter((tbl) => offerTable(tbl) || tbl.id === tableId) : all;
}

export function TableBinding({ binding, onChange, appId, disabled, definition, node, singleValue = false, offerTable, noneFit, plainRead = false, paged = false }: TableBindingProps) {
    const { t } = useTranslation();
    const { tables: allTables, isLoading } = useAppTables(appId);
    // A code component reads only the tables its shape fits (offerTable); the binding's own table stays listed.
    const tables = offeredTables(allTables, offerTable, binding.tableId);
    const tableId = binding.tableId || '';
    const fields = fieldsForTable(allTables, tableId);

    const notice = tablesNotice(t, { appId, isLoading, offered: tables.length, all: allTables.length, noneFit });
    if (notice) return <p className="text-xs text-[var(--text-secondary)]">{notice}</p>;

    const filters = Array.isArray(binding.filter) ? binding.filter : [];
    const patch = (p: Partial<BindingDraft>) => onChange({ ...binding, ...p });

    return (
        <div className="flex flex-col gap-2">
            <select
                className={INPUT_CLS}
                value={tableId}
                onChange={(e) => paged
                    ? onChange({ kind: 'records', tableId: e.target.value, limit: binding.limit })
                    : patch({ tableId: e.target.value })}
                disabled={disabled}
                aria-label={t('studio_apps_panels.binding.source_table', 'Source table')}
            >
                <option value="">{t('studio_apps_panels.binding.pick_table', 'Pick a table…')}</option>
                {tables.map((tbl) => <option key={tbl.id} value={tbl.id}>{tbl.name || tbl.key}</option>)}
            </select>

            {tableId ? (
                <>
                    <FilterRowsEditor
                        fields={paged ? fields : [...fields, ...relationFilterFields(allTables, tableId)]}
                        filters={filters}
                        onChange={(filter) => patch({ filter: filter.length ? filter : undefined })}
                        allowFormula
                        allowGroups
                        allowIgnoreCase
                        disabled={disabled}
                        definition={definition}
                        node={node}
                    />

                    {!plainRead && filters.length > 1 ? (
                        <MatchMode match={binding.match} onChange={(match) => patch({ match })} disabled={disabled} />
                    ) : null}
                    {paged ? null : (
                        <>
                            <SearchOption
                                search={binding.search}
                                fields={fields}
                                onChange={(search) => patch({ search })}
                                disabled={disabled}
                                definition={definition}
                                node={node}
                            />
                            <SortLevels
                                binding={binding}
                                fields={fields}
                                disabled={disabled}
                                maxLevels={plainRead ? 1 : undefined}
                                onPatch={({ sort, orderBy }) => {
                                    // `orderBy` exists only on a binding that sorts on several columns.
                                    const { orderBy: _dropped, ...rest } = binding;
                                    onChange(orderBy === undefined ? { ...rest, sort } : { ...rest, sort, orderBy });
                                }}
                            />
                        </>
                    )}

                    {plainRead ? null : <RelatedFields
                        binding={binding}
                        tables={allTables}
                        columnsOnly={paged}
                        fields={fields}
                        disabled={disabled}
                        onPatch={(p) => {
                            // `expand` and `fields` exist only on a binding that uses them.
                            const next = { ...binding, ...p };
                            if (next.expand === undefined) delete next.expand;
                            if (next.fields === undefined) delete next.fields;
                            onChange(next);
                        }}
                    />}

                    <RowCount binding={binding} onChange={onChange} disabled={disabled} plainRead={plainRead} paged={paged} />

                    {/* A tile bound to a TABLE had no way to name the column,
                        although the runtime applies `pick` to record/records
                        exactly as it does to a saved view — so the tile was
                        handed the whole row array and showed an object where a
                        number belonged. */}
                    {singleValue ? (
                        <PickValueField
                            pick={binding.pick}
                            columns={fields.map((f) => f.key)}
                            onChange={(pick) => patch({ pick })}
                            disabled={disabled}
                        />
                    ) : null}
                </>
            ) : null}
        </div>
    );
}
