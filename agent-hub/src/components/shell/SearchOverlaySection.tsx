import type { PillGroupProps } from './SearchOverlay.types';
import type { SearchGroupView } from './searchGroups';
import useTranslation from '../../hooks/useTranslation';

const PillGroup = ({ value, onChange, options, ariaLabel }: PillGroupProps) => (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex flex-wrap h-auto min-h-8 bg-[var(--bg-tertiary)]/60 rounded-full p-0.5 border border-[var(--border-subtle)]">
        {options.map(opt => (
            <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={value === opt.value}
                onClick={() => onChange(opt.value)}
                data-testid={`search-filter-${opt.value}`}
                className={`px-3 h-7 text-[12px] font-medium rounded-full transition-all ${
                    value === opt.value
                        ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-sm'
                        : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'
                }`}
            >
                {opt.label}
            </button>
        ))}
    </div>
);

/**
 * Which group to show: All, or one of the groups that has results. Shown only
 * when results come from more than one group; there is nothing to choose
 * between otherwise.
 */
export function SearchOverlaySection({ groups, value, onChange }: { groups: SearchGroupView[]; value: string; onChange: (value: string) => void }) {
    const { t } = useTranslation();
    if (groups.length < 2 && value === 'all') return null;
    return (
        <div className="flex-shrink-0 flex items-center flex-wrap gap-2 px-5 py-3 border-b border-[var(--border-subtle)]">
            <PillGroup
                value={value}
                onChange={onChange}
                options={[
                    { value: 'all', label: t('search.filter_all', 'All') },
                    ...groups.map((g) => ({ value: g.def.key, label: t(g.def.labelKey, g.def.label) })),
                ]}
                ariaLabel={t('search.filter_label', 'Show')}
            />
        </div>
    );
}
