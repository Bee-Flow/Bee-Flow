import { useMemo } from 'react';
import { ArrowDown, ArrowLeft, RotateCw, SearchX } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { FilterTabs } from '@/ui/FilterTabs';
import { SearchField } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { type BasicChoice } from './basicChoices';
import { filterCounts, matching, type Filter, type Item } from './catalogue';
import { SettingRows, TopicPicker } from './SettingRows';

const PAGE_SIZE = 25;

export interface Criteria {
    filter: Filter;
    topic: string;
    query: string;
    limit: number;
    scope?: Pick<BasicChoice, 'id' | 'rows'>;
}

export const start: Criteria = { filter: 'all', topic: '', query: '', limit: PAGE_SIZE };

interface Props {
    items: Item[];
    criteria: Criteria;
    set: (criteria: Criteria) => void;
    edit: (item: Item) => void;
}

function Toolbar({ items, criteria, set }: Omit<Props, 'edit'>) {
    const { t } = useTranslation();
    const { filter, topic, query, scope } = criteria;
    const counts = filterCounts(items);
    const filters: Filter[] = ['all', 'saved'];
    if (counts.pending || filter === 'pending') filters.push('pending');
    filters.push('installation');
    const back = () => set({ ...start, filter });
    if (scope) return (
        <div className="flex flex-wrap items-center gap-3">
            <Button icon={ArrowLeft} variant="ghost" size="sm" onClick={back}>{t('server_settings.all_topics')}</Button>
            <span className="font-medium">{t('server_settings.basic.name.' + scope.id)}</span>
        </div>
    );
    return (
        <div className="flex flex-col gap-3">
            <SearchField label={t('server_settings.search_settings')} value={query} wrapperClassName="w-full"
                onChange={value => set({ ...criteria, query: value, limit: PAGE_SIZE })} />
            <FilterTabs label={t('server_settings.filter')} value={filter}
                onChange={next => set({ ...start, query, filter: next })}
                options={filters.map(id => ({
                    id, label: t('server_settings.filter.' + id),
                    icon: id === 'pending' ? <RotateCw aria-hidden="true" className="size-3.5" /> : undefined,
                    count: id === 'saved' || id === 'pending' ? counts[id] : undefined,
                }))} />
            {topic && <Button className="self-start" icon={ArrowLeft} size="sm" variant="ghost" onClick={back}>
                {t('server_settings.all_topics')}
            </Button>}
        </div>
    );
}

function Results({ items, criteria, set, edit }: Props) {
    const { t } = useTranslation();
    const { filter, topic, query, scope, limit } = criteria;
    const matches = useMemo(() => scope
        ? items.filter(item => scope.rows.some(s => s.name === item.name))
        : matching(items, filter, topic, query), [items, filter, topic, query, scope]);
    const clear = () => set(start);
    if (!matches.length) return (
        <EmptyState icon={SearchX} title={t('server_settings.empty')}
            message={t('server_settings.empty.' + (topic || query ? 'filtered' : filter))}
            action={<Button onClick={clear}>{t('server_settings.clear')}</Button>} />
    );
    if (!scope && !topic && !query.trim() && (filter === 'all' || filter === 'installation')) {
        return <TopicPicker items={matches} select={id => set({ ...criteria, topic: id })} />;
    }
    return (
        <>
            {query && (
                <div className={cx('flex flex-wrap items-center justify-between gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <span role="status">{t('server_settings.results', { shown: Math.min(limit, matches.length), count: matches.length })}</span>
                    <Button size="sm" variant="ghost" onClick={clear}>{t('server_settings.clear')}</Button>
                </div>
            )}
            <SettingRows items={matches.slice(0, limit)} edit={edit} />
            {limit < matches.length && (
                <Button className="self-center" icon={ArrowDown} onClick={() => set({ ...criteria, limit: limit + PAGE_SIZE })}>
                    {t('server_settings.more', { count: Math.min(PAGE_SIZE, matches.length - limit) })}
                </Button>
            )}
        </>
    );
}

export function Advanced(props: Props) {
    const { t } = useTranslation();
    return (
        <div className="flex min-w-0 flex-col gap-5">
            <Toolbar {...props} />
            {props.criteria.filter === 'installation' && <Banner message={t('server_settings.names_only')} />}
            <Results {...props} />
        </div>
    );
}
