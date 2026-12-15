import { useMemo, useState } from 'react';
import { ArrowDown, ArrowRight, RefreshCw, RotateCw, SearchX } from 'lucide-react';
import { useServerSettings, type ServerSettings } from '@/api/queries/serverSettings';
import Spinner from '@/components/shared/Spinner';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { FilterTabs } from '@/ui/FilterTabs';
import { IconButton } from '@/ui/IconButton';
import { SearchField, Select } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { catalogue, filterCounts, matching, type Filter, type Item } from './catalogue';
import { SettingEditor } from './SettingEditor';
import { SettingRows } from './SettingRows';

const PAGE_SIZE = 30;
const start: Criteria = { filter: 'common', topic: '', query: '', limit: PAGE_SIZE };

interface Criteria { filter: Filter; topic: string; query: string; limit: number }

function Toolbar({ items, criteria, set, refreshing, reload }: {
    items: Item[]; criteria: Criteria; set: (criteria: Criteria) => void; refreshing: boolean; reload: () => void;
}) {
    const { t, resolvedLocale } = useTranslation();
    const { filter, topic, query } = criteria;
    const counts = useMemo(() => filterCounts(matching(items, 'all', topic, query)), [items, topic, query]);
    const options: Filter[] = ['common', 'all', 'editable', 'custom', 'reference'];
    if (counts.pending || criteria.filter === 'pending') options.splice(4, 0, 'pending');
    const groups = useMemo(() => {
        const available = filter === 'common' ? items : matching(items, filter, '', '');
        const topics = new Map(available.map(item => [item.group, !!item.setting]));
        const sorted = Array.from(topics, ([id, editable]) => ({ id, editable, label: t('server_settings.group.' + id, id) }))
            .sort((a, b) => a.label.localeCompare(b.label, resolvedLocale));
        return { editable: sorted.filter(g => g.editable), reference: sorted.filter(g => !g.editable) };
    }, [items, filter, resolvedLocale, t]);
    function choose(next: Filter) {
        if (next === 'common') return set(start);
        const compatible = topic && matching(items, next, topic, '').length > 0;
        set({ ...start, filter: next, query, topic: compatible ? topic : '' });
    }
    function search(change: Partial<Criteria>) {
        set({ ...criteria, ...change, filter: filter === 'common' ? 'all' : filter, limit: PAGE_SIZE });
    }
    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <SearchField label={t('server_settings.search')} value={criteria.query} onChange={query => search({ query })}
                    wrapperClassName="min-w-[min(100%,14rem)] flex-1" />
                <Select aria-label={t('server_settings.topic')} value={criteria.topic} onChange={e => search({ topic: e.target.value })}
                    wrapperClassName="max-w-[calc(100%-3.5rem)]">
                    <option value="">{t('server_settings.all_topics')}</option>
                    {Object.entries(groups).map(([kind, topics]) => topics.length > 0 && (
                        <optgroup key={kind} label={t('server_settings.topics.' + kind)}>
                            {topics.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
                        </optgroup>
                    ))}
                </Select>
                <IconButton label={t('server_settings.refresh')} icon={RefreshCw} onClick={reload} disabled={refreshing} />
            </div>
            <FilterTabs label={t('server_settings.filter')} value={filter} onChange={choose}
                options={options.map(id => ({
                    id, label: t('server_settings.filter.' + id),
                    icon: id === 'pending' ? <RotateCw aria-hidden="true" className="size-3.5" /> : undefined,
                    count: id === 'common' ? undefined : counts[id],
                }))} />
        </div>
    );
}

function Results({ items, criteria, set, edit }: {
    items: Item[]; criteria: Criteria; set: (criteria: Criteria) => void; edit: (item: Item) => void;
}) {
    const { t } = useTranslation();
    const { filter, topic, query, limit } = criteria;
    const matches = useMemo(() => matching(items, filter, topic, query), [items, filter, topic, query]);
    const common = filter === 'common';
    const clear = () => set({ ...start, filter: 'all' });
    if (!matches.length) return (
        <EmptyState icon={SearchX} title={t('server_settings.empty')}
            message={t('server_settings.empty.' + (topic || query ? 'filtered' : filter))}
            action={<Button onClick={clear}>{t('server_settings.show_all')}</Button>} />
    );
    return (
        <>
            {!common && (
                <div className={cx('flex flex-wrap items-center justify-between gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <span role="status">{t('server_settings.results', { shown: Math.min(limit, matches.length), count: matches.length })}</span>
                    {(query || topic) && <Button size="sm" variant="ghost" onClick={clear}>{t('server_settings.clear')}</Button>}
                </div>
            )}
            {filter === 'reference' && <Banner message={t('server_settings.names_only')} />}
            <SettingRows items={matches.slice(0, limit)} common={common} edit={edit} />
            {limit < matches.length && (
                <Button className="self-center" icon={ArrowDown} onClick={() => set({ ...criteria, limit: limit + PAGE_SIZE })}>
                    {t('server_settings.more', { count: Math.min(PAGE_SIZE, matches.length - limit) })}
                </Button>
            )}
            {common && <Button className="self-start" icon={ArrowRight} onClick={clear}>{t('server_settings.show_all')}</Button>}
        </>
    );
}

function LoadedPanel({ data, refresh, refreshing, failed }: {
    data: ServerSettings; refresh: () => Promise<ServerSettings | undefined>; refreshing: boolean; failed: boolean;
}) {
    const { t } = useTranslation();
    const [criteria, setCriteria] = useState(start);
    // An in-flight refresh must never advance the revision of an open draft.
    const [editing, select] = useState<(Item & { revision: number }) | null>(null);
    const [notice, setNotice] = useState('');
    const items = useMemo(() => catalogue(data, t), [data, t]);
    const reload = () => { setNotice(''); void refresh(); };
    const set = (next: Criteria) => { setNotice(''); setCriteria(next); };
    async function refreshDraft() {
        const updated = await refresh();
        const setting = updated?.settings.find(row => row.name === editing?.name);
        if (!editing || !updated || !setting) return false;
        select({ ...editing, setting, revision: updated.revision });
        return true;
    }
    function saved(pending: boolean) {
        setNotice(t(pending ? 'server_settings.saved_pending' : 'server_settings.saved', { name: editing?.title }));
        select(null);
    }
    return (
        <div className="flex min-w-0 flex-col gap-6 text-[var(--ui-text)]">
            <Toolbar items={items} criteria={criteria} set={set} refreshing={refreshing} reload={reload} />
            {failed && <Banner tone="danger" message={t('server_settings.refresh_error')} />}
            {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice('')} />}
            <Results items={items} criteria={criteria} set={set} edit={item => { setNotice(''); select({ ...item, revision: data.revision }); }} />
            {editing?.setting && <SettingEditor key={editing.name} setting={editing.setting} revision={editing.revision}
                detail={editing.detail} refreshSeconds={data.refreshSeconds} close={() => select(null)} saved={saved} reload={refreshDraft} />}
        </div>
    );
}

export default function ServerSettingsPanel() {
    const { t } = useTranslation();
    const query = useServerSettings();
    if (query.isPending) return <Spinner label={t('server_settings.loading')} />;
    if (!query.data) return <Banner tone="danger" message={t('server_settings.load_error')}
        action={<Button onClick={() => void query.refetch()}>{t('server_settings.retry')}</Button>} />;
    return <LoadedPanel data={query.data} failed={query.isRefetchError} refreshing={query.isFetching}
        refresh={async () => {
            const result = await query.refetch();
            return result.isSuccess ? result.data : undefined;
        }} />;
}
