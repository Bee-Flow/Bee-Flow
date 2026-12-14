import { Search, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { FILTERS, filterWords, matchesFilter } from './logicImpact';
import type { ActionRow, Impact, LogicFilter } from './logicImpact';

export function ImpactPills({ impacts }: { impacts: Impact[] }) {
    const { t } = useTranslation();
    const words = filterWords(t);
    if (!impacts.length) return null;
    return (
        <span className="studio-logic-pills">
            {impacts.map(impact => <span key={impact} data-effect={impact}>{words[impact]}</span>)}
        </span>
    );
}

export interface ToolbarProps {
    rows: ActionRow[];
    search: string;
    onSearch: (term: string) => void;
    filter: LogicFilter;
    onFilter: (filter: LogicFilter) => void;
}

export default function LogicToolbar({ rows, search, onSearch, filter, onFilter }: ToolbarProps) {
    const { t } = useTranslation();
    const words = filterWords(t);
    const prompt = t('studio_logic.search', 'Find a screen, action or table');
    return (
        <div className="studio-logic-toolbar">
            <label>
                <Search size={16} aria-hidden />
                <input value={search} placeholder={prompt} aria-label={prompt} onChange={(e) => onSearch(e.target.value)} />
            </label>
            {search && <button type="button" className="studio-logic-clear" onClick={() => onSearch('')}
                aria-label={t('studio_logic.clear', 'Clear search')}><X size={15} aria-hidden /></button>}
            <div role="group" aria-label={t('studio_logic.filter', 'Filter by effect')}>
                {FILTERS.map(key => {
                    const count = rows.filter(row => matchesFilter(row, key)).length;
                    return (
                        <button key={key} type="button" onClick={() => onFilter(key)} aria-pressed={key === filter}>
                            {words[key]} <span>{count}</span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
