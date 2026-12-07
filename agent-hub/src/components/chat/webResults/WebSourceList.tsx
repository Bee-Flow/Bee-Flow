/**
 * The sources of the web results card, one row each: a small picture when the search kept one (else the site's
 * initial in a ring; no favicon is fetched), the title as a link that opens in a new tab without a referrer, a quiet
 * line with the site, the date and "PDF", and two lines of the snippet. Compact rows (the short card) keep only the
 * title and the quiet line.
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { openableUrl } from '../a2ui/links';
import { useOwnPictureSrc } from './WebResultsPhotos';
import type { MergedSource, WebSearchAnswer } from './webResultsModel';

function Initial({ host }: { host: string }) {
    return (
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full border border-[var(--ui-border)] font-medium uppercase text-[var(--ui-text-muted)]">
            {host.charAt(0) || '·'}
        </span>
    );
}

function Thumb({ source }: { source: MergedSource }) {
    const src = useOwnPictureSrc();
    const [broken, setBroken] = useState(false);
    if (!source.image || broken) return <Initial host={source.host} />;
    return (
        <img src={src(source.image.url)} alt="" aria-hidden="true" loading="lazy" onError={() => setBroken(true)}
            className="size-10 shrink-0 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] object-cover" />
    );
}

function MetaLine({ source }: { source: MergedSource }) {
    const { t } = useTranslation();
    const { day } = useLocaleFormat();
    const when = source.date ? day(source.date) : source.dateText ?? '';
    const parts = [source.site || source.host, when, source.kind === 'pdf' ? t('chat_web_results.pdf', 'PDF') : ''].filter(Boolean);
    if (!parts.length) return null;
    return <p className={cx('m-0 truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{parts.join(' · ')}</p>;
}

/** `compact`: title and the quiet line only, for the short card above the answer. */
function SourceRow({ source, newTabHint, compact }: { source: MergedSource; newTabHint: string; compact: boolean }) {
    const href = openableUrl(source.url);
    const title = href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby={newTabHint}
            className={cx('font-medium text-[var(--ui-text)] no-underline hover:underline', FOCUS_RING)}>{source.title}</a>
    ) : <span className="font-medium text-[var(--ui-text)]">{source.title}</span>;
    return (
        <li className={cx('flex gap-3', compact ? 'py-1.5' : 'py-2.5')}>
            {!compact && <Thumb source={source} />}
            <div className={cx('min-w-0 flex-1', TEXT_SM)}>
                <div className="truncate">{title}</div>
                <MetaLine source={source} />
                {!compact && source.snippet && <p className={cx('m-0 mt-0.5 line-clamp-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{source.snippet}</p>}
            </div>
        </li>
    );
}

export function WebSourceList({ sources, newTabHint, compact = false }: { sources: readonly MergedSource[]; newTabHint: string; compact?: boolean }) {
    const { t } = useTranslation();
    return (
        <ul aria-label={t('chat_web_results.tab_sources', 'Sources')} className="m-0 list-none divide-y divide-[var(--ui-border)] p-0">
            {sources.map((s) => <SourceRow key={s.url} source={s} newTabHint={newTabHint} compact={compact} />)}
        </ul>
    );
}

/** Google's answer box or knowledge panel, when the search had one: one quiet block with its source. */
export function QuickAnswer({ answer, newTabHint }: { answer: WebSearchAnswer | null; newTabHint: string }) {
    const { t } = useTranslation();
    if (!answer) return null;
    const href = openableUrl(answer.url);
    return (
        <div className={cx('mb-2 border-l-2 border-[var(--ui-border-strong)] pl-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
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
