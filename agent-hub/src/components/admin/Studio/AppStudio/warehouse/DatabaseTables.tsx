import { useState } from 'react';
import { ListPlus } from 'lucide-react';
import type { DatabaseRelation } from '@/api/studioWarehouse';
import { Checkbox, SearchField } from '@/ui/fields';
import useTranslation from '@/hooks/useTranslation';
import type { WizardState } from './sourceWizardModel';
import { sameTable, qualifiedName, type PendingTable } from './databaseQueue';

type T = ReturnType<typeof useTranslation>['t'];
export const relationText = (r: DatabaseRelation, t: T): string =>
    (r.schema ? r.schema + '.' : '') + r.name + (r.view ? t('studio_warehouse.db.view_suffix', ' (view)') : '');

interface TableProps {
    list: DatabaseRelation[];
    state: WizardState;
    set: (fn: (s: WizardState) => WizardState) => void;
}

function toggled(queue: PendingTable[], table: PendingTable) {
    return queue.some((r) => sameTable(r, table)) ? queue.filter((r) => !sameTable(r, table)) : [...queue, table];
}

/** Select more tables by metadata only. Only one relation's columns are in the wizard at a time. */
export function DatabaseTables({ list, state, set }: TableProps) {
    const { t } = useTranslation();
    const [query, search] = useState('');
    const match = list.length > 7 ? query.trim().toLocaleLowerCase() : '';
    const queue = state.pendingTables;
    const rows = list.map((r) => ({ item: { schema: r.schema ?? '', relation: r.name }, label: relationText(r, t) }))
        .filter(({ item, label }) => !sameTable(state.database, item) && label.toLocaleLowerCase().includes(match));
    return (
        <details className="studio-table-selection studio-database-columns">
            <summary><ListPlus size={16} aria-hidden />{t('studio_workspace.db_more', 'Add more tables from this connection')}
                {queue.length > 0 && <span>{queue.length}</span>}
            </summary>
            <p>{t('studio_workspace.db_separate', 'Choose the tables to review next. Each becomes a separate draft. You confirm each source before it loads.')}</p>
            {list.length > 7 && <SearchField value={query} onChange={search} label={t('studio_workspace.db_find_more', 'Find another table or view')} />}
            <div className="studio-database-list">
                {rows.map(({ item, label }) => (
                    <label className="flex items-center gap-2 text-xs" key={JSON.stringify(item)}>
                        <Checkbox checked={queue.some((r) => sameTable(r, item))} onChange={() => set((s) => ({ ...s, pendingTables: toggled(s.pendingTables, item) }))} />
                        <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
                    </label>
                ))}
                {!rows.length && <p role="status">{t('studio_workspace.no_relation', 'No matching tables or views.')}</p>}
            </div>
        </details>
    );
}

export function TableProgress({ state, saved }: { state: WizardState; saved: number }) {
    const { t } = useTranslation();
    const queue = state.pendingTables;
    if (!queue.length && !saved) return null;
    return (
        <div className="studio-table-progress" role="status">
            {state.kind === 'database' && state.database.relation && (
                <strong>{t('studio_workspace.db_progress', 'Table {i} of {total} · {table}', { i: saved + 1, total: saved + 1 + queue.length, table: qualifiedName(state.database) })}</strong>
            )}
            {queue.length > 0 && <span>{t('studio_workspace.db_next', 'Up next · {table}', { table: qualifiedName(queue[0]) })}</span>}
            {saved > 0 && <span>{t('studio_workspace.db_stored', 'Saved as drafts in Sources · {n}. Confirm each one to start loading.', { n: saved })}</span>}
        </div>
    );
}
