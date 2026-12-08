/**
 * The controls of the expanded web results card: a text filter, the sites and searches as chips, "With photo" and
 * "PDF", a period and the sort order. Everything works on the list already on screen: nothing is asked again.
 * A control only shows when it can change something (a period needs dated sources, query chips a second search).
 */
import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { FilterChip } from '@/ui/FilterChip';
import { SearchField, Select } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { isFiltered, type WebResultsFilter, type WebResultsPeriod, type WebResultsSort } from './webResultsModel';

interface WebResultsOptions {
    sites: Array<{ host: string; count: number }>;
    queries: string[];
    hasDates: boolean;
    hasPdf: boolean;
    hasSourcePhotos: boolean;
}

interface FiltersProps {
    filter: WebResultsFilter;
    onFilter: (next: WebResultsFilter) => void;
    sort: WebResultsSort;
    onSort: (next: WebResultsSort) => void;
    options: WebResultsOptions;
    onClear: () => void;
}

const MAX_SITE_CHIPS = 8;

function toggled(list: readonly string[], value: string): string[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

function SortAndPeriod({ filter, onFilter, sort, onSort, options, t }: Omit<FiltersProps, 'onClear'> & { t: TranslateFn }) {
    return (
        <div className="flex flex-wrap gap-2">
            {options.hasDates && (
                <Select aria-label={t('chat_web_results.period_label', 'Period')} value={filter.period}
                    onChange={(e) => onFilter({ ...filter, period: e.target.value as WebResultsPeriod })}>
                    <option value="all">{t('chat_web_results.period_all', 'Any time')}</option>
                    <option value="week">{t('chat_web_results.period_week', 'Past week')}</option>
                    <option value="month">{t('chat_web_results.period_month', 'Past month')}</option>
                    <option value="year">{t('chat_web_results.period_year', 'Past year')}</option>
                </Select>
            )}
            <Select aria-label={t('chat_web_results.sort_label', 'Sort')} value={sort} onChange={(e) => onSort(e.target.value as WebResultsSort)}>
                <option value="relevance">{t('chat_web_results.sort_relevance', 'Relevance')}</option>
                {options.hasDates && <option value="newest">{t('chat_web_results.sort_newest', 'Newest first')}</option>}
                {options.hasDates && <option value="oldest">{t('chat_web_results.sort_oldest', 'Oldest first')}</option>}
                <option value="site">{t('chat_web_results.sort_site', 'Site A–Z')}</option>
            </Select>
        </div>
    );
}

function Chips({ filter, onFilter, options, t }: Pick<FiltersProps, 'filter' | 'onFilter' | 'options'> & { t: TranslateFn }) {
    const sites = options.sites.length > 1 ? options.sites.slice(0, MAX_SITE_CHIPS) : [];
    const queries = options.queries.length > 1 ? options.queries : [];
    return (
        <div className="flex flex-wrap gap-2">
            {sites.length > 0 && (
                <div role="group" aria-label={t('chat_web_results.sites_label', 'Sites')} className="contents">
                    {sites.map(({ host, count }) => (
                        <FilterChip key={host} label={host} count={count} selected={filter.hosts.includes(host)}
                            onChange={() => onFilter({ ...filter, hosts: toggled(filter.hosts, host) })} />
                    ))}
                </div>
            )}
            {queries.length > 0 && (
                <div role="group" aria-label={t('chat_web_results.queries_label', 'Searches')} className="contents">
                    {queries.map((q) => (
                        <FilterChip key={q} label={`“${q}”`} selected={filter.queries.includes(q)}
                            onChange={() => onFilter({ ...filter, queries: toggled(filter.queries, q) })} />
                    ))}
                </div>
            )}
            {options.hasSourcePhotos && (
                <FilterChip label={t('chat_web_results.with_photo', 'With photo')} selected={filter.withPhoto} onChange={(on) => onFilter({ ...filter, withPhoto: on })} />
            )}
            {options.hasPdf && (
                <FilterChip label={t('chat_web_results.pdf', 'PDF')} selected={filter.pdfOnly} onChange={(on) => onFilter({ ...filter, pdfOnly: on })} />
            )}
        </div>
    );
}

export function WebResultsFilters(props: FiltersProps) {
    const { t } = useTranslation();
    const { filter, onFilter, onClear } = props;
    const fieldId = useId();
    // "Clear filters" goes away once pressed: the keyboard lands on the filter field, not at the top of the page.
    const clear = () => {
        onClear();
        document.getElementById(fieldId)?.focus();
    };
    return (
        <div className="mb-2 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                <SearchField id={fieldId} value={filter.text} onChange={(text) => onFilter({ ...filter, text })} label={t('chat_web_results.filter_label', 'Filter sources')} wrapperClassName="min-w-[12rem] flex-1" />
                <SortAndPeriod {...props} t={t} />
            </div>
            <Chips filter={filter} onFilter={onFilter} options={props.options} t={t} />
            {isFiltered(filter) && (
                <button type="button" onClick={clear} className={cx('self-start text-[var(--ui-text-muted)] underline hover:text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}>
                    {t('chat_web_results.clear', 'Clear filters')}
                </button>
            )}
        </div>
    );
}
