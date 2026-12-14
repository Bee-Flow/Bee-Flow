import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDownAZ, Search, SearchX } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { StudioApp } from './types';

interface Props {
    apps: StudioApp[];
    editableIds: Set<string>;
    children: (app: StudioApp) => ReactNode;
}

type Access = 'all' | 'owner' | 'builder' | 'shared';
type Visibility = 'any' | 'draft' | 'live';
const normal = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function accessOf(app: StudioApp, editableIds: Set<string>): Access {
    return editableIds.has(app.id) ? app.buildRole ?? 'owner' : 'shared';
}

function selectApps({ apps, editableIds }: Omit<Props, 'children'>, access: Access, status: Visibility, query: string, alphabetical: boolean) {
    const words = normal(query.trim()).split(/\s+/).filter(Boolean);
    const matches = apps.filter(app => {
        if (access !== 'all' && accessOf(app, editableIds) !== access) return false;
        if (status !== 'any' && Boolean(app.isPublished) !== (status === 'live')) return false;
        const text = normal([app.name, app.description].join(' '));
        return words.every(word => text.includes(word));
    });
    if (alphabetical) {
        const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
        return matches.sort((a, b) => compare(a.name ?? '', b.name ?? ''));
    }
    return matches;
}

const CHOICE = 'h-9 min-w-0 max-w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] px-2 text-[13px] text-[var(--text-primary)]';

/** Search the cards already returned to this viewer. Editing rights and card actions stay with the original list. */
export default function AppCollection({ apps, editableIds, children }: Props) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [access, setAccess] = useState<Access>('all');
    const [status, setStatus] = useState<Visibility>('any');
    const [byName, setByName] = useState(false);
    const filtered = useMemo(() => selectApps({ apps, editableIds }, access, status, query, byName), [apps, editableIds, access, status, query, byName]);
    const reset = () => { setQuery(''); setAccess('all'); setStatus('any'); };
    const filtering = query || access !== 'all' || status !== 'any';
    return (
        <div className="@container flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
                <label className="relative min-w-0 flex-[1_1_100%] @min-[54rem]:max-w-[32rem] @min-[54rem]:flex-[1_1_16rem]">
                    <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-2.5 text-[var(--text-tertiary)]" />
                    <input type="search" className={CHOICE + ' w-full pl-9'} value={query} onChange={e => setQuery(e.target.value)}
                        aria-label={t('studio_workspace.gallery_find', 'Search apps')}
                        placeholder={t('studio_workspace.gallery_placeholder', 'Search by name or description')} />
                </label>
                <select className={CHOICE} value={access} aria-label={t('studio_workspace.gallery_filter', 'Filter apps by access')}
                    onChange={e => setAccess(e.target.value as Access)}>
                    <option value="all">{t('studio_workspace.gallery_all', 'All apps')}</option>
                    <option value="owner">{t('studio_workspace.gallery_owned', 'My apps')}</option>
                    <option value="builder">{t('studio_workspace.gallery_build', 'Co-editing')}</option>
                    <option value="shared">{t('studio_workspace.gallery_shared', 'Shared with me')}</option>
                </select>
                <select className={CHOICE} value={status} aria-label={t('studio_workspace.gallery_status', 'Publication status')}
                    onChange={e => setStatus(e.target.value as Visibility)}>
                    <option value="any">{t('studio_workspace.gallery_any', 'All statuses')}</option>
                    <option value="draft">{t('studio_workspace.gallery_drafts', 'Drafts')}</option>
                    <option value="live">{t('studio_workspace.gallery_live', 'Published apps')}</option>
                </select>
                <span className="flex-1" />
                <span className="tabular-nums text-xs text-[var(--text-secondary)]" role="status">
                    {t('studio_workspace.gallery_total', '{count} of {total}', { count: filtered.length, total: apps.length })}
                </span>
                <label className="relative min-w-0">
                    <ArrowDownAZ size={16} aria-hidden className="pointer-events-none absolute left-2 top-2.5 text-[var(--text-tertiary)]" />
                    <select className={CHOICE + ' pl-8'} value={byName ? 'name' : 'recent'} onChange={e => setByName(e.target.value === 'name')}
                        aria-label={t('studio_workspace.gallery_order', 'Sort apps')}>
                        <option value="recent">{t('studio_workspace.gallery_latest', 'Recently edited')}</option>
                        <option value="name">{t('studio_workspace.gallery_name', 'Name A–Z')}</option>
                    </select>
                </label>
            </div>
            {filtering && <button type="button" className="mx-4 mt-2 self-start text-xs text-[var(--text-secondary)] underline underline-offset-2" onClick={reset}>
                {t('studio_workspace.gallery_clear', 'Clear search and filters')}
            </button>}
            <div key={JSON.stringify([access, status, query, byName])} className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
                {filtered.length ? (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-3">
                        {filtered.map(children)}
                    </div>
                ) : (
                    <div role="status" className="flex flex-col items-center gap-3 py-16 text-sm text-[var(--text-secondary)]">
                        <SearchX size={28} aria-hidden />
                        {t('studio_workspace.gallery_none', 'No matching apps')}
                    </div>
                )}
            </div>
        </div>
    );
}
