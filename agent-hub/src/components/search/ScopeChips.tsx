import { FilterChip } from '@/ui/FilterChip';
import { SegmentedControl } from '@/ui/SegmentedControl';
import useTranslation from '@/hooks/useTranslation';
import { EXTRA_SCOPES, SEARCH_SCOPES, type FilterCounts, type SearchFilterKey } from '../shell/searchGroups';

/**
 * The six scopes of the search, always all six and always with their count,
 * zeros included: a member sees that everything was searched and where the
 * matches are (proposal 5.8). Then Agents, Assignments and Studio, only while
 * they have matches. One is chosen at a time.
 */
export function ScopeChips({ counts, value, onChange }: {
    counts: FilterCounts;
    value: SearchFilterKey;
    onChange: (scope: SearchFilterKey) => void;
}) {
    const { t } = useTranslation();
    const chips = [...SEARCH_SCOPES, ...EXTRA_SCOPES.filter(({ key }) => counts[key] > 0 || value === key)];
    return (
        <div role="group" aria-label={t('find.scopes_label', 'Show results in')} className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]" data-testid="search-scopes">
            {chips.map((s) => (
                <span key={s.key} data-testid={`search-filter-${s.key}`} className="contents">
                    <FilterChip
                        label={t('find.scope_count', '{scope} {count}', { scope: t(s.labelKey, s.label), count: counts[s.key] })}
                        selected={value === s.key}
                        onChange={() => onChange(s.key)}
                    />
                </span>
            ))}
        </div>
    );
}

/** Where a search runs: in one project, or everywhere. */
export type SearchWhere = 'project' | 'everywhere';

/**
 * Inside a project the search starts on that project and widens to
 * everywhere in one click; it replaces the separate "Search this project".
 */
export function WhereSwitch({ projectName, value, onChange }: { projectName: string | null; value: SearchWhere; onChange: (where: SearchWhere) => void }) {
    const { t } = useTranslation();
    return (
        <SegmentedControl<SearchWhere>
            label={t('find.where_label', 'Search in')}
            value={value}
            onChange={onChange}
            className="max-w-full"
            options={[
                { id: 'project', label: projectName ? t('find.in_project', 'In {project}', { project: projectName }) : t('find.this_project', 'This project') },
                { id: 'everywhere', label: t('find.everywhere', 'Everywhere') },
            ]}
        />
    );
}

/** The project whose page is open (`/app/projects/<id>[/…]`), or null. */
export function projectOfPath(pathname: string): string | null {
    const parts = pathname.split('/').filter(Boolean);
    if (parts[0] !== 'app' || parts[1] !== 'projects') return null;
    const id = parts[2] ? decodeURIComponent(parts[2]) : '';
    return id && id !== 'new' ? id : null;
}
