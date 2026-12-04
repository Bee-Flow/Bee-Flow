// The overview's controls: the search field ("/" goes there), the period as a quiet menu, list or grid, and the type
// chips (each a Tab stop and a pressed or unpressed button, as filter chips are elsewhere; one row that scrolls
// sideways where it does not fit, never two, with room for the focus ring). Where a list's column headings order it
// (`headingsSort`), the sort is a menu only where there are none (the grid). Where the places column does not fit (a
// tablet, a phone) the place is one menu in the row, and the period sits in the sort menu.
import { useEffect, useRef, type RefObject } from 'react';
import { ArrowDownWideNarrow, CalendarDays, Grid3x3, LayoutGrid, List } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { FileKindMark } from '@/components/files/fileParts';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import { Menu, type MenuItem } from '@/ui/Menu';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { FAMILIES, kindOfFamily, type Family } from './families';
import { PERIODS } from './rowGroups';
import { familyLabel, periodLabel, placeLabel, sortLabel } from './overviewWords';
import type { OverviewFilters, OverviewLayout, OverviewSort } from './useOverviewFilters';

const SORTS: readonly OverviewSort[] = ['updated', 'oldest', 'name', 'created'];

/** "/" anywhere outside a field puts the cursor in the search. */
function useSlashToSearch(input: RefObject<HTMLDivElement | null>) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
            const field = input.current?.querySelector('input');
            if (!field) return;
            e.preventDefault();
            field.focus();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [input]);
}

function periodItems(f: Pick<OverviewFilters, 'period' | 'setPeriod'>, t: ReturnType<typeof useTranslation>['t'], group?: string): MenuItem[] {
    return PERIODS.map((p) => ({ id: `period-${p}`, label: periodLabel(p, t), checked: f.period === p, group, onSelect: () => f.setPeriod(p) }));
}

/** What the toolbar reads and sets; the period is left out where a list has none (the Templates tab). */
type ToolbarFilters = Pick<OverviewFilters, 'query' | 'sort' | 'layout' | 'setLayout'> & Partial<Pick<OverviewFilters, 'period' | 'setPeriod'>> & {
    setQuery: (query: string) => void;
    setSort: (sort: OverviewSort) => void;
    /** The views offered (all three where none are named). */
    layouts?: readonly OverviewLayout[];
};

/**
 * The search, period, sort and view. Below the laptop width the place is one menu here (`places`) and the period
 * joins the sort menu. The Templates tab uses it too: no places, no period, its own sorts.
 */
export function OverviewToolbar({ f, places, sorts = SORTS, headingsSort = false }: { f: ToolbarFilters; places?: MenuItem[]; sorts?: readonly OverviewSort[]; headingsSort?: boolean }) {
    const { t } = useTranslation();
    const searchRef = useRef<HTMLDivElement>(null);
    useSlashToSearch(searchRef);
    const sortItems = (group?: string): MenuItem[] => sorts.map((s) => ({ id: `sort-${s}`, label: sortLabel(s, t), checked: f.sort === s, group, onSelect: () => f.setSort(s) }));
    const period = f.period && f.setPeriod ? { period: f.period, setPeriod: f.setPeriod } : null;
    const narrowMenu = [...sortItems(t('documents_overview.sort.title', 'Sort')), ...(period ? periodItems(period, t, t('documents_overview.period.title', 'Period')) : [])];
    return (
        <div className="flex w-full min-w-0 items-center gap-2" data-testid="overview-toolbar">
            {/* The search is 420 wide where that fits and never under 240; what is left goes between it and the menus. */}
            <div ref={searchRef} className="min-w-0 flex-1 lg:min-w-[240px] lg:flex-[0_1_420px]" data-testid="overview-search">
                <SearchField value={f.query} onChange={f.setQuery} label={t('documents_overview.search.label', 'Search names and text')} />
            </div>
            <span className="hidden min-w-0 flex-1 lg:block" />
            {places && (
                <span className="shrink-0 lg:hidden" data-testid="overview-places-menu">
                    <Menu items={places} label={places.find((p) => p.checked)?.label ?? placeLabel('all', t)} button={{ variant: 'secondary', size: 'sm' }} />
                </span>
            )}
            <span className="shrink-0 lg:hidden"><Menu items={narrowMenu} icon={ArrowDownWideNarrow} label={t('documents_overview.sort.title', 'Sort')} /></span>
            {period && <span className="hidden shrink-0 lg:inline-flex"><Menu items={periodItems(period, t)} icon={CalendarDays} label={periodLabel(period.period, t)} button={{ variant: 'ghost', size: 'sm' }} /></span>}
            {!(headingsSort && f.layout === 'list') && <span className="hidden shrink-0 lg:inline-flex" data-testid="overview-sort-menu"><Menu items={sortItems()} icon={ArrowDownWideNarrow} label={sortLabel(f.sort, t)} button={{ variant: 'ghost', size: 'sm' }} /></span>}
            <span className="hidden shrink-0 sm:inline-flex">
                <SegmentedControl iconOnly label={t('documents_overview.view', 'Show as')} value={f.layout} onChange={f.setLayout}
                    options={[{ id: 'list' as const, label: t('documents_overview.view_list', 'List'), icon: List }, { id: 'grid' as const, label: t('documents_overview.view_grid', 'Grid'), icon: LayoutGrid }, { id: 'tiles' as const, label: t('documents_overview.view_tiles', 'Small grid'), icon: Grid3x3 }].filter((o) => !f.layouts || f.layouts.includes(o.id))} />
            </span>
        </div>
    );
}

/** A type chip's look, also the Templates tab's output chips: white with a border, the chosen one in the app's selected state. */
export function chipClass(on: boolean): string {
    return cx('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 transition-colors duration-[var(--ui-motion-fast)] pointer-coarse:h-10', TEXT_SM, FOCUS_RING,
        on ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)] font-medium text-[var(--ui-on-primary)]'
            : 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]');
}

/** The type chips: All, then each family by its glyph and name (no counts, as in any file app); the chosen one in the app's selected state. */
export function TypeChips({ f, families = FAMILIES }: { f: Pick<OverviewFilters, 'family' | 'setFamily'>; families?: readonly Family[] }) {
    const { t } = useTranslation();
    const ids: Array<Family | 'all'> = ['all', ...families];
    const current = f.family ?? 'all';
    const choose = (id: Family | 'all') => f.setFamily(id === 'all' ? null : id);
    return (
        <div role="group" aria-label={t('documents_overview.types', 'Type')} data-testid="overview-type-chips"
            className="-m-1 flex min-w-0 scroll-pe-8 items-center gap-2 overflow-x-auto p-1 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]">
            {ids.map((id) => {
                const on = current === id;
                return (
                    <button key={id} type="button" aria-pressed={on} data-testid={`overview-type-${id}`}
                        onClick={() => choose(id)} className={chipClass(on)}
                        // Reached with Tab, the chip comes fully into sight, its end clear of the fade (scroll-pe-8).
                        onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}>
                        {id !== 'all' && <FileKindMark kind={kindOfFamily(id)} small inked />}
                        {familyLabel(id, t)}
                    </button>
                );
            })}
            {/* Room under the fade at the end, so the last chip (and its focus ring) never sits under it. */}
            <span aria-hidden="true" className="w-6 shrink-0" />
        </div>
    );
}
