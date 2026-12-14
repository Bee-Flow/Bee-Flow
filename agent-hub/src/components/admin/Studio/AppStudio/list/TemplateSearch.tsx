import { useState } from 'react';
import { Search } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { StudioTemplate } from './types';
import { templateTexts } from './templateText';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const featured = (tpl: StudioTemplate) => tpl.source === 'builtin' && tpl.id === 'app-project-desk';

export function useTemplateSearch(templates: StudioTemplate[] | null) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('');
    const words = fold(query).split(/\s+/);
    const all = (templates ?? []).map(tpl => {
        const text = templateTexts(tpl, t);
        const search = fold([text.title, text.category, text.description, tpl.title, tpl.description, ...(tpl.tags ?? [])].join(' '));
        return { tpl, text, search, promoted: featured(tpl) };
    });
    const categories = [...new Set(all.map(({ text }) => text.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const own = all.some(({ tpl }) => tpl.source === 'captured');
    const active = categories.includes(filter) || (own && filter === '::own') ? filter : '';
    const matches = all.filter(({ tpl, text, search }) =>
        (!active || (active === '::own' ? tpl.source === 'captured' : text.category === active)) &&
        words.every(word => search.includes(word))
    ).sort((a, b) => Number(b.promoted) - Number(a.promoted));
    const clear = () => { setQuery(''); setFilter(''); };
    const field = 'rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] py-2 text-sm text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]';
    const controls = <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 grow basis-56">
            <Search size={16} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} className={field + ' w-full pl-9 pr-3'}
                aria-label={t('studio_operations.templates_search', 'Search templates')}
                placeholder={t('studio_operations.templates_hint', 'Search by task, app or subject')} />
        </label>
        {(categories.length > 1 || own) && <select value={active} onChange={event => setFilter(event.target.value)}
            aria-label={t('studio_operations.templates_category', 'Template category')} className={field + ' min-w-0 max-w-full px-3'}>
            <option value="">{t('studio_operations.templates_all', 'All categories')}</option>
            {own && <option value="::own">{t('studio_operations.templates_own', 'Our templates')}</option>}
            {categories.map(category => <option key={category} value={category}>{category}</option>)}
        </select>}
        <span role="status" className="text-xs tabular-nums text-[var(--text-secondary)]">
            {t('studio_operations.templates_count', '{count} of {total}', { count: matches.length, total: all.length })}
        </span>
        {!matches.length && <div className="w-full py-8 text-center text-sm text-[var(--text-secondary)]">
            {t('studio_operations.templates_none', 'No matching templates.')}
            <button type="button" className="ml-2 font-medium text-[var(--accent-primary)] hover:underline" onClick={clear}>
                {t('studio_operations.templates_clear', 'Clear search and filters')}
            </button>
        </div>}
    </div>;
    return { matches, controls };
}
