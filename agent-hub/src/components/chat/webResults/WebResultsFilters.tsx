/**
 * The controls of the full sources view. The searches of the answer are a short list of their own (one of them, or
 * all); under it one row: a text filter, the sites as one menu with their counts, a period, the order, and "With
 * photo" and "PDF" as toggles. Everything works on the list already on screen: nothing is asked again.
 *
 * A control is only drawn when it can change the list (webResultsModel.ts controlsOf): no period for sources without
 * dates, no sites menu when every site has one source, no text filter for a list read at a glance.
 */
import type { KeyboardEventHandler } from 'react';
import { Check } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { SearchField } from '@/ui/fields';
import { Menu, type MenuItem } from '@/ui/Menu';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import { cx, FOCUS_RING_INSET, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { WebResultsControls, WebResultsFilter, WebResultsPeriod, WebResultsSort } from './webResultsModel';

interface FiltersProps {
    filter: WebResultsFilter;
    onFilter: (next: WebResultsFilter) => void;
    sort: WebResultsSort;
    onSort: (next: WebResultsSort) => void;
    controls: WebResultsControls;
    /** The text filter's id, for the focus to go to after "Clear filters". */
    fieldId: string;
}

const MENU_BUTTON = { variant: 'secondary', size: 'sm' } as const;

function periodLabel(t: TranslateFn, period: WebResultsPeriod): string {
    if (period === 'week') return t('chat_web_results.period_week', 'Past week');
    if (period === 'month') return t('chat_web_results.period_month', 'Past month');
    if (period === 'year') return t('chat_web_results.period_year', 'Past year');
    return t('chat_web_results.period_all', 'Any time');
}

function sortLabel(t: TranslateFn, sort: WebResultsSort): string {
    if (sort === 'newest') return t('chat_web_results.sort_newest', 'Newest first');
    if (sort === 'oldest') return t('chat_web_results.sort_oldest', 'Oldest first');
    if (sort === 'site') return t('chat_web_results.sort_site', 'Site A–Z');
    return t('chat_web_results.sort_relevance', 'Relevance');
}

interface SearchRow { id: string; label: string; count: number }

function SearchChoice({ row, checked, onChoose, onKeys }: { row: SearchRow; checked: boolean; onChoose: () => void; onKeys: KeyboardEventHandler<HTMLButtonElement> }) {
    return (
        <button type="button" role="radio" aria-checked={checked} data-roving="" tabIndex={checked ? 0 : -1} onClick={onChoose} onKeyDown={onKeys} title={row.label}
            className={cx(
                'flex min-h-8 w-full min-w-0 items-center gap-2 rounded-[var(--ui-radius-md)] px-2 text-left pointer-coarse:min-h-10',
                checked ? 'bg-[var(--ui-bg-subtle)] font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]',
                TEXT_SM, FOCUS_RING_INSET,
            )}>
            <Check aria-hidden="true" className={cx('size-3.5 shrink-0', !checked && 'invisible')} />
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
            <span className={cx('shrink-0 tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)}>{row.count}</span>
        </button>
    );
}

/** One of the searches, or all of them: a short list, each with how many sources it found. */
export function SearchList({ queries, total, filter, onFilter }: { queries: WebResultsControls['queries']; total: number; filter: WebResultsFilter; onFilter: (next: WebResultsFilter) => void }) {
    const { t } = useTranslation();
    if (!queries.length) return null;
    const chosen = filter.queries[0] ?? '';
    const rows: SearchRow[] = [
        { id: '', label: t('chat_web_results.all_searches', 'All searches'), count: total },
        ...queries.map((q) => ({ id: q.query, label: `“${q.query}”`, count: q.count })),
    ];
    const ids = rows.map((r) => r.id);
    const choose = (id: string) => onFilter({ ...filter, queries: id ? [id] : [] });
    return (
        <div>
            <p className={cx('m-0 mb-1 px-2 font-medium text-[var(--ui-text-muted)]', TEXT_XS)} aria-hidden="true">{t('chat_web_results.queries_label', 'Searches')}</p>
            <div role="radiogroup" aria-label={t('chat_web_results.queries_label', 'Searches')} className="flex flex-col">
                {rows.map((row) => (
                    <SearchChoice key={row.id} row={row} checked={row.id === chosen} onChoose={() => choose(row.id)} onKeys={(e) => onRovingKeyDown(e, ids, chosen, choose)} />
                ))}
            </div>
        </div>
    );
}

function siteItems(t: TranslateFn, { filter, onFilter, controls }: FiltersProps): MenuItem[] {
    const group = t('chat_web_results.sites_label', 'Sites');
    const chosen = filter.hosts[0] ?? '';
    return [
        { id: '', label: t('chat_web_results.all_sites', 'All sites'), group, checked: !chosen, onSelect: () => onFilter({ ...filter, hosts: [] }) },
        ...controls.sites.map(({ host, count }) => ({ id: host, label: host, hint: String(count), group, checked: host === chosen, onSelect: () => onFilter({ ...filter, hosts: [host] }) })),
    ];
}

function Menus(props: FiltersProps & { t: TranslateFn }) {
    const { filter, onFilter, sort, onSort, controls, t } = props;
    return (
        <>
            {controls.sites.length > 0 && (
                <Menu button={MENU_BUTTON} align="left" label={filter.hosts[0] ?? t('chat_web_results.all_sites', 'All sites')} items={siteItems(t, props)} />
            )}
            {controls.periods.length > 0 && (
                <Menu button={MENU_BUTTON} align="left" label={periodLabel(t, filter.period)} items={controls.periods.map((period) => ({
                    id: period, label: periodLabel(t, period), group: t('chat_web_results.period_label', 'Period'), checked: period === filter.period,
                    onSelect: () => onFilter({ ...filter, period }),
                }))} />
            )}
            {controls.sorts.length > 0 && (
                <Menu button={MENU_BUTTON} align="left" label={sortLabel(t, sort)} items={controls.sorts.map((order) => ({
                    id: order, label: sortLabel(t, order), group: t('chat_web_results.sort_label', 'Sort'), checked: order === sort,
                    onSelect: () => onSort(order),
                }))} />
            )}
        </>
    );
}

/** An on/off filter beside the menus, the same size as their buttons: pressed, it carries a tick. */
function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
    return (
        <Button {...MENU_BUTTON} aria-pressed={on} icon={on ? Check : undefined} onClick={() => onChange(!on)} className="aria-pressed:bg-[var(--ui-bg-selected)]">
            {label}
        </Button>
    );
}

/** Whether the row of menus and toggles has anything in it. */
function hasChoices(controls: WebResultsControls): boolean {
    return controls.sites.length > 0 || controls.periods.length > 0 || controls.sorts.length > 0 || controls.withPhoto || controls.pdf;
}

export function WebResultsFilters(props: FiltersProps) {
    const { t } = useTranslation();
    const { filter, onFilter, controls, fieldId } = props;
    if (!controls.text && !hasChoices(controls)) return null;
    // Pinned to the top of the list that scrolls under it, on the surface's own colour: the controls stay whole and
    // usable below the panel's header (the panel and the drawer both pad their scrolling area by 1rem).
    return (
        <div role="group" aria-label={t('chat_web_results.filter_label', 'Filter sources')} data-sticky-filters=""
            className="sticky -top-3 z-10 -mx-4 -my-2 flex flex-col gap-2 bg-[var(--ui-bg-surface)] px-4 py-2">
            {controls.text && (
                <SearchField id={fieldId} value={filter.text} onChange={(text) => onFilter({ ...filter, text })} label={t('chat_web_results.filter_label', 'Filter sources')} />
            )}
            {hasChoices(controls) && (
                <div className="flex flex-wrap items-center gap-2">
                    <Menus {...props} t={t} />
                    {controls.withPhoto && (
                        <Toggle label={t('chat_web_results.with_photo', 'With photo')} on={filter.withPhoto} onChange={(on) => onFilter({ ...filter, withPhoto: on })} />
                    )}
                    {controls.pdf && (
                        <Toggle label={t('chat_web_results.pdf', 'PDF')} on={filter.pdfOnly} onChange={(on) => onFilter({ ...filter, pdfOnly: on })} />
                    )}
                </div>
            )}
        </div>
    );
}
