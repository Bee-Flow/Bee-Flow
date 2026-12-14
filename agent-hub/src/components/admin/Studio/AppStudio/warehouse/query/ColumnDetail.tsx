/**
 * The column panel, opened by a click on a column's header in the preview: its type and personal
 * mark, its profile (empty, distinct, range, most frequent), where it comes from, and what in the app
 * uses it. It takes the place of the steps in the right panel; closing it brings the steps back.
 */
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { ModelTablesApi, RecipeColumn } from '@/api/studioWarehouseModels';
import { ImpactList } from '../map/ImpactList';
import { useFieldImpact } from '../models/modelTableQueries';
import { personalKindText, typeText } from '../sourcesModel';
import HistoryToggle from './HistoryToggle';
import type { ColumnProfile } from './ProfileHeader';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

/** Where a column comes from, in words. */
function originText(column: RecipeColumn | undefined, tableName: (ref: string) => string, t: T): string {
    if (!column) return t('studio_table.column.origin_unknown', 'Not known for this step.');
    const fields = column.reads.map((r) => r.field).join(', ');
    if (column.how === 'derived') return fields ? t('studio_table.column.origin_derived', 'Made by a formula from {fields}', { fields }) : t('studio_table.column.origin_formula', 'Made by a formula');
    if (column.how === 'aggregate') return t('studio_table.column.origin_aggregate', 'A figure per group, from {fields}', { fields: fields || column.key });
    if (column.how === 'group_key') return t('studio_table.column.origin_group', 'The rows are grouped by this column');
    const first = column.reads[0];
    return first ? t('studio_table.column.origin_pass', '{field} of {table}', { field: first.field, table: tableName(first.table) }) : t('studio_table.column.origin_unknown', 'Not known for this step.');
}

/**
 * How many rows of the profile have no value: the rows without one, and for a text column the ones
 * whose text is blank. Null when the profile does not say (no counts for this column). 0 is shown.
 */
function emptyOf(p: Pick<ColumnProfile, 'rows' | 'filled' | 'empty'>): number | null {
    if (typeof p.rows !== 'number' || typeof p.filled !== 'number') return typeof p.empty === 'number' ? p.empty : null;
    return Math.max(0, p.rows - p.filled) + (p.empty ?? 0);
}

export interface ColumnDetailProps {
    api: ModelTablesApi;
    appId: string;
    tableId: string;
    profile: ColumnProfile;
    column: RecipeColumn | undefined;
    tableName: (ref: string) => string;
    format: (n: number) => string;
    onClose: () => void;
    actions?: ReactNode;
}

function Fact({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex justify-between gap-2 text-xs">
            <dt className="text-[var(--text-tertiary)]">{label}</dt>
            <dd className="text-right text-[var(--text-primary)]">{value}</dd>
        </div>
    );
}

export default function ColumnDetail({ api, appId, tableId, profile: p, column, tableName, format, onClose, actions }: ColumnDetailProps) {
    const { t } = useTranslation();
    const impact = useFieldImpact(api, appId, tableId, p.key);
    const top = p.top ?? [];
    return (
        <section className="flex flex-col gap-3" data-testid="column-detail" aria-label={t('studio_table.column.aria', 'Column {name}', { name: p.key })}>
            <div className="flex items-center justify-between gap-2">
                <Button size="sm" variant="ghost" onClick={onClose}>{t('studio_table.column.back', '‹ Steps')}</Button>
                <h3 className="truncate text-sm font-medium text-[var(--text-primary)]">{p.key}</h3>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
                {[p.type ? typeText(p.type, t) : null, p.personal ? t('studio_warehouse.grid.personal', 'Personal: {kind}', { kind: personalKindText(p.personal, t) }) : t('studio_table.column.not_personal', 'not personal')].filter(Boolean).join(' · ')}
            </p>
            {actions}
            <dl className="flex flex-col gap-1">
                {emptyOf(p) !== null ? <Fact label={t('studio_table.column.empty', 'Empty')} value={format(emptyOf(p) as number)} /> : null}
                {p.distinct !== undefined ? <Fact label={t('studio_table.column.distinct', 'Different values')} value={format(p.distinct)} /> : null}
                {p.min != null ? <Fact label={t('studio_table.column.lowest', 'Lowest')} value={p.min} /> : null}
                {p.max != null ? <Fact label={t('studio_table.column.highest', 'Highest')} value={p.max} /> : null}
            </dl>
            {top.length ? (
                <div className="flex flex-col gap-1">
                    <span className={MUTED}>{t('studio_query.profile.top', 'Most frequent')}</span>
                    <ul className="flex flex-col gap-0.5 text-xs text-[var(--text-secondary)]">
                        {top.map((v) => <li key={v.value} className="flex justify-between gap-2"><span className="truncate">{v.value === '' ? t('studio_query.profile.blank', '(blank)') : v.value}</span><span>{format(v.count)}</span></li>)}
                    </ul>
                </div>
            ) : null}
            <HistoryToggle api={api} appId={appId} tableId={tableId} column={p.key} />
            <div className="flex flex-col gap-1">
                <span className={MUTED}>{t('studio_table.column.comes_from', 'Comes from')}</span>
                <span className="text-xs text-[var(--text-primary)]">{originText(column, tableName, t)}</span>
            </div>
            <div className="flex flex-col gap-1">
                <span className={MUTED}>{t('studio_table.column.used_by', 'Used by')}</span>
                {impact.data ? <ImpactList items={impact.data} /> : null}
            </div>
        </section>
    );
}
