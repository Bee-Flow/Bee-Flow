import { useMemo, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import useAppTables from '../bi/useAppTables';
import type { AppDefinition } from '../inspector/appDefinition';
import type { LogicRow } from './logicRows.types';
import type { LogicTableProps } from './LogicaTab.types';
import LogicActionDialog from './LogicActionDialog';
import { LogicTable } from './LogicTable';
import LogicToolbar from './LogicToolbar';
import { describeRows, filterWords, groupRows, matchesFilter, searchRows } from './logicImpact';
import type { LogicFilter } from './logicImpact';

interface Props extends Pick<LogicTableProps, 'statusOf' | 'onReveal' | 'noticesByRow'> {
    rows: LogicRow[];
    automations: LogicRow[];
    appId: string;
    titleFor: (id?: string | null) => string | null;
    definition: AppDefinition | null;
    commit?: (def: AppDefinition) => void;
    selected: string;
    select: (key: string) => void;
}

export default function LogicExplorer(props: Props) {
    const { rows, automations, definition, titleFor, appId, select, selected } = props;
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<LogicFilter>('all');
    const { tables } = useAppTables(appId);
    const all = useMemo(() => {
        const names = new Map<string, string>();
        for (const table of tables) {
            names.set(table.id, table.name || table.key);
            names.set(table.key, table.name || table.key);
        }
        const tableName = (id?: string | null) => id ? names.get(id) ?? null : null;
        return describeRows([...rows, ...automations], definition ?? {}, { titleFor, tableName }, t);
    }, [rows, automations, definition, tables, titleFor, t]);
    const matched = useMemo(() => searchRows(all, search, filterWords(t)), [all, search, t]);
    const shown = matched.filter(row => matchesFilter(row, filter));
    const active = all.find(row => row.key === selected);

    return (
        <div className="studio-logic-explorer">
            <LogicToolbar rows={matched} search={search} onSearch={setSearch} filter={filter} onFilter={setFilter} />
            {shown.length ? (
                <LogicTable groups={groupRows(shown.filter(row => row.kind !== 'automation'))}
                    automations={shown.filter(row => row.kind === 'automation')} statusOf={props.statusOf}
                    noticesByRow={props.noticesByRow} onReveal={props.onReveal} onInspect={row => select(row.key)} t={t} />
            ) : (
                <div role="status" className="studio-logic-empty">
                    {t('studio_logic.nothing_found', 'No actions match these filters.')}
                    <button type="button" onClick={() => { setSearch(''); setFilter('all'); }}>
                        {t('studio_logic.reset', 'Clear filters')}
                    </button>
                </div>
            )}
            {active && definition && <LogicActionDialog key={active.key} definition={definition} selected={active} rows={all}
                commit={props.commit} onClose={() => select('')} onSelect={row => select(row.key)} />}
        </div>
    );
}
