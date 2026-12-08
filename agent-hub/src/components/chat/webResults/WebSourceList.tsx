/**
 * The sources of an answer in the full view, one row each: a quiet line with the site's mark, its name, the date and
 * "PDF" (and "Cited" when the answer links to the page), the title as a link that opens in a new tab without a
 * referrer, two lines of the snippet without the date the quiet line already shows, and the picture the search kept
 * of the page, when it kept one.
 *
 * A site's mark is its icon when the search kept a copy of it (the member's own stored file, fetched by the server),
 * else two letters of its own name on the surface. The browser fetches no icon from the site or from a service,
 * which would tell them who reads what.
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { cx, FOCUS_RING, FOCUS_RING_INSET, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Tag } from '@/ui/Tag';
import { openableUrl } from '../a2ui/links';
import { useOwnPictureSrc } from './WebResultsPhotos';
import { type MergedSource, type WebSearchAnswer, type WebSearchSource } from './webResultsModel';
import { siteMark, siteName, snippetOf } from './webSourceFacts';

const MARK_SIZE = { sm: 'size-5 rounded-[5px] text-[10px]', md: 'size-8 rounded-[var(--ui-radius-sm)] text-[11px]' } as const;

/**
 * The site's mark: the stored copy of its icon when the source has one (`icon`, an own storage address: any other
 * address shows nothing), else two letters of its domain; the letters too when the icon does not load. `md`: as
 * large as a tile's picture. The site's name stands next to it, so the icon says nothing to a screen reader.
 */
export function SiteMark({ host, icon, size = 'sm' }: { host: string; icon?: string; size?: keyof typeof MARK_SIZE }) {
    const src = useOwnPictureSrc();
    const [broken, setBroken] = useState('');
    const address = icon && broken !== icon ? src(icon) : '';
    if (address) {
        return <img src={address} alt="" loading="lazy" data-site-icon="" onError={() => setBroken(icon ?? '')} className={cx('shrink-0 object-contain', MARK_SIZE[size])} />;
    }
    return (
        <span aria-hidden="true" data-site-mark=""
            className={cx('inline-flex shrink-0 select-none items-center justify-center border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] font-semibold leading-none tracking-tight text-[var(--ui-text-muted)]', MARK_SIZE[size])}>
            {siteMark(host) || '·'}
        </span>
    );
}

/** The date of a source as the reader's language writes it; the engine's own words when it is no date. */
function useSourceDate(): (source: WebSearchSource) => string {
    const { day } = useLocaleFormat();
    return (source) => (source.date ? day(source.date) : source.dateText ?? '');
}

function MetaLine({ source, cited }: { source: MergedSource; cited: boolean }) {
    const { t } = useTranslation();
    const when = useSourceDate()(source);
    const parts = [siteName(source), when, source.kind === 'pdf' ? t('chat_web_results.pdf', 'PDF') : ''].filter(Boolean);
    return (
        <p className={cx('m-0 flex min-w-0 items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
            <SiteMark host={source.host} icon={source.icon} />
            <span className="min-w-0 truncate">{parts.join(' · ')}</span>
            {cited && <Tag label={t('chat_web_results.cited', 'Cited')} className="shrink-0" />}
        </p>
    );
}

/** The picture the search kept of the page: the member's own stored copy, or nothing. */
function Kept({ source }: { source: MergedSource }) {
    const src = useOwnPictureSrc();
    const [broken, setBroken] = useState(false);
    if (!source.image || broken) return null;
    return (
        <img src={src(source.image.url)} alt="" loading="lazy" onError={() => setBroken(true)}
            className="size-14 shrink-0 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] object-cover" />
    );
}

function SourceRow({ source, cited, newTabHint }: { source: MergedSource; cited: boolean; newTabHint: string }) {
    const href = openableUrl(source.url);
    const snippet = snippetOf(source);
    const title = href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby={newTabHint}
            className={cx('rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text)] no-underline hover:underline', FOCUS_RING_INSET)}>{source.title}</a>
    ) : <span className="font-medium text-[var(--ui-text)]">{source.title}</span>;
    return (
        <li className="flex gap-3 py-3" data-cited={cited ? '' : undefined}>
            <div className={cx('flex min-w-0 flex-1 flex-col gap-1', TEXT_SM)}>
                <MetaLine source={source} cited={cited} />
                {/* Two lines at most; the link's focus ring is drawn inside it, where the clamp does not cut it off. */}
                <div className="line-clamp-2 break-words">{title}</div>
                {snippet && <p className={cx('m-0 line-clamp-2 break-words text-[var(--ui-text-muted)]', TEXT_SM)}>{snippet}</p>}
            </div>
            <Kept source={source} />
        </li>
    );
}

export function WebSourceList({ sources, cited, newTabHint }: { sources: readonly MergedSource[]; cited: readonly string[]; newTabHint: string }) {
    const { t } = useTranslation();
    return (
        <ul aria-label={t('chat_web_results.tab_sources', 'Sources')} className="m-0 list-none divide-y divide-[var(--ui-border)] p-0">
            {sources.map((s) => <SourceRow key={s.url} source={s} cited={cited.includes(s.url)} newTabHint={newTabHint} />)}
        </ul>
    );
}

/** The search engine's own short answer, when the search had one: one quiet block with its source. */
export function QuickAnswer({ answer, newTabHint }: { answer: WebSearchAnswer | null; newTabHint: string }) {
    const { t } = useTranslation();
    if (!answer) return null;
    const href = openableUrl(answer.url);
    return (
        <div className={cx('border-l-2 border-[var(--ui-border-strong)] pl-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <p className="m-0 font-medium text-[var(--ui-text)]">{answer.title || t('chat_web_results.quick_answer', 'Quick answer')}</p>
            <p className="m-0">{answer.text}</p>
            {href && (
                <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby={newTabHint} className={cx('text-[var(--ui-text-muted)] underline', TEXT_XS, FOCUS_RING)}>
                    {t('chat_web_results.source', 'Source')}
                </a>
            )}
        </div>
    );
}
