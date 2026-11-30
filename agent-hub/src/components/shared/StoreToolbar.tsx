// The one toolbar of the Agents and the Skills store: the search field, the filters, how many are shown, and the
// sort order, in one row. The two stores were built apart and had each their own field, chips and wording; a list
// of agents and a list of skills are the same kind of page.
import { SearchField, Select } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

export interface StoreChip { key: string; label: string }

export interface StoreToolbarProps {
    search: { value: string; onChange: (value: string) => void; label: string; placeholder: string; testId: string };
    chips: readonly StoreChip[];
    chip: string;
    onChip: (key: string) => void;
    /** What the chips choose, for a screen reader ("Show"). */
    chipsLabel: string;
    chipTestId: (key: string) => string;
    /** "3 of 12 agents". */
    count?: { text: string; testId: string } | null;
    sort?: { value: string; onChange: (value: string) => void; label: string; options: readonly StoreChip[] } | null;
}

export default function StoreToolbar({ search, chips, chip, onChip, chipsLabel, chipTestId, count, sort }: StoreToolbarProps) {
    return (
        <div className="flex flex-wrap items-center gap-2" data-testid="store-toolbar">
            <SearchField value={search.value} onChange={search.onChange} label={search.label} placeholder={search.placeholder}
                data-testid={search.testId} wrapperClassName="w-full sm:w-64" />
            <div role="tablist" aria-label={chipsLabel} className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                {chips.map(({ key, label }) => {
                    const on = chip === key;
                    return (
                        <button key={key} type="button" role="tab" aria-selected={on} onClick={() => onChip(key)} data-testid={chipTestId(key)}
                            className={cx('inline-flex h-8 shrink-0 items-center rounded-full px-3 transition-colors duration-[var(--ui-motion-fast)]', TEXT_SM, FOCUS_RING,
                                on ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]')}>
                            {label}
                        </button>
                    );
                })}
            </div>
            {count && <span className={cx('shrink-0 text-[var(--ui-text-subtle)]', TEXT_SM)} data-testid={count.testId}>{count.text}</span>}
            {sort && (
                <Select aria-label={sort.label} value={sort.value} onChange={(e) => sort.onChange(e.target.value)} wrapperClassName="w-44 shrink-0" data-testid="store-sort">
                    {sort.options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                </Select>
            )}
        </div>
    );
}
