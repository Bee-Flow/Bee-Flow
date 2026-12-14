import { useRef } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { MUTED } from './assignmentUi';

interface SearchProps { value: string; onChange: (value: string) => void }

export function AssignmentSearch({ value, onChange }: SearchProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLInputElement>(null);
    const label = t('cowork_routines.home.search', 'Search assignments');
    const clear = () => { onChange(''); ref.current?.focus(); };
    return <div className="cowork-assignment-search">
        <Search size={16} aria-hidden="true" />
        <input ref={ref} type="search" autoComplete="off" aria-label={label} placeholder={label} value={value}
            onChange={event => onChange(event.target.value)} onKeyDown={event => {
                if (event.key === 'Escape' && value) { event.preventDefault(); event.stopPropagation(); clear(); }
            }} />
        {value && <IconButton icon={X} size="sm" label={t('cowork_routines.home.clear', 'Clear search')} onClick={clear} />}
    </div>;
}

export function SearchResult({ query, count }: { query: string; count: number }) {
    const { t } = useTranslation();
    return <p role="status" className={`${MUTED} [overflow-wrap:anywhere]`}>{count
        ? t('cowork_routines.home.matches', 'Results for “{query}” ({count})', { query, count })
        : t('cowork_routines.home.no_results', 'No assignments found for “{query}”.', { query })}</p>;
}

export function AssignmentReadFailure({ retry, shared, stale }: { retry: () => void; shared?: boolean; stale?: boolean }) {
    const { t } = useTranslation();
    const message = stale ? t('cowork_routines.home.outdated', 'Your assignments may be out of date.')
        : shared ? t('cowork_routines.home.shared_failed', 'Shared assignments could not be loaded.')
            : t('assignments.load_failed', 'Your assignments could not be loaded.');
    return <Banner tone={stale ? 'warning' : 'danger'} message={message} action={
        <Button size="sm" variant="secondary" onClick={retry}>{t('cowork_routines.home.retry', 'Retry')}</Button>
    } />;
}
