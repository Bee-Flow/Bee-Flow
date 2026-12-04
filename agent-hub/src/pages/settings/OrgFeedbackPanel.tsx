import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { RangeParams } from '@/utils/usageHelpers';
import { AlertBanner, EmptyInline } from './usage/kit';
import { FeedbackRow } from './usage/quality/FeedbackRow';
import { feedbackCounts, filterFeedback, approvalPct, type FeedbackFilter } from './usage/quality/qualityModel';
import { useFeedbackReport } from './usage/quality/qualityData';
import { FilterChip } from '@/ui/FilterChip';
import { IconButton } from '@/ui/IconButton';
import { SearchField } from '@/ui/fields';
import { TEXT_XS, cx } from '@/ui/cx';

// Trigger the action-required banner when approval drops below this threshold on a meaningful sample.
const FEEDBACK_POSITIVE_ALERT_PCT = 60;
const FEEDBACK_MIN_SAMPLE = 5;
const PAGE_SIZE = 10;
const NO_FEEDBACK_SUMMARY = { total: 0, thumbs_up: 0, thumbs_down: 0, with_comments: 0 };

const TH = cx('whitespace-nowrap px-3 pb-2.5 text-left font-medium text-[var(--ui-text-subtle)]', TEXT_XS);

interface OrgFeedbackPanelProps {
    rangeParams: RangeParams;
    showTokens?: boolean;
    /** Ask for names instead of pseudonyms (the page records it in the access audit log). */
    reveal?: boolean;
}

export default function OrgFeedbackPanel({ rangeParams, reveal = false }: OrgFeedbackPanelProps) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<FeedbackFilter>('all');
    const [search, setSearch] = useState('');
    const [pageNum, setPageNum] = useState(0);
    const [open, setOpen] = useState<string | null>(null);

    const report = useFeedbackReport(rangeParams, reveal);
    const loading = report.isFetching;
    const feedback = useMemo(() => report.data?.feedback ?? [], [report.data]);
    const summary = report.data?.summary ?? NO_FEEDBACK_SUMMARY;
    const counts = useMemo(() => feedbackCounts(feedback), [feedback]);
    const filtered = useMemo(() => filterFeedback(feedback, filter, search), [feedback, filter, search]);
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    // The report can shrink under the reader (a shorter range): a page past
    // the end would read as "no entries" while there are some.
    const currentPage = Math.min(pageNum, totalPages - 1);
    const paged = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

    const pct = approvalPct(summary);
    const rated = (Number(summary.thumbs_up) || 0) + (Number(summary.thumbs_down) || 0);
    const choose = (next: FeedbackFilter) => { setFilter(next); setPageNum(0); };

    const chips: { id: FeedbackFilter; label: string }[] = [
        { id: 'all', label: t('org.feedback_chip_all', 'All') },
        { id: 'positive', label: t('org.feedback_chip_positive', 'Positive') },
        { id: 'negative', label: t('org.feedback_chip_negative', 'Negative') },
        { id: 'comments', label: t('org.feedback_chip_comments', 'With comment') },
        { id: 'with_convo', label: t('org.feedback_chip_with_convo', 'Shared conversation') },
    ];

    return (
        <div className="flex flex-col gap-4">
            {pct !== null && rated >= FEEDBACK_MIN_SAMPLE && pct < FEEDBACK_POSITIVE_ALERT_PCT && (
                <AlertBanner
                    severity={pct < 40 ? 'red' : 'amber'}
                    message={t('org.feedback_alert', 'Approval is {pct}% on {n} ratings. Review the negative comments.', { pct, n: rated })}
                    ctaLabel={t('org.feedback_alert_cta', 'Review negatives')}
                    onCta={() => choose('negative')}
                />
            )}
            <section aria-label={t('org.feedback_title', 'User Feedback')} className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3 pb-1 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 pb-3.5 pt-2.5">
                    <div role="group" aria-label={t('org.feedback_filters', 'Feedback filters')} className="flex flex-wrap items-center gap-1">
                        {chips.map(c => (
                            <FilterChip key={c.id} label={`${c.label} · ${counts[c.id]}`} selected={filter === c.id} onChange={() => choose(c.id)} />
                        ))}
                    </div>
                    <SearchField
                        value={search}
                        onChange={(value) => { setSearch(value); setPageNum(0); }}
                        label={t('org.feedback_search_label', 'Search feedback')}
                        placeholder={t('org.feedback_search_placeholder', 'Search comments')}
                        wrapperClassName="w-60"
                    />
                </div>
                {paged.length === 0 ? (
                    <EmptyInline boxed text={loading ? t('org.feedback_loading', 'Loading feedback...') : t('org.feedback_empty', 'No feedback entries')} />
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[900px] border-collapse">
                            <thead>
                                <tr>
                                    <th className={TH}>{t('org.feedback_col_rating', 'Rating')}</th>
                                    <th className={TH}>{t('org.feedback_col_comment', 'Comment')}</th>
                                    <th className={TH}>{t('org.feedback_col_where', 'Where')}</th>
                                    <th className={TH}>{t('org.feedback_col_model', 'Model')}</th>
                                    <th className={TH}>{t('org.feedback_col_member', 'Member')}</th>
                                    <th className={`${TH} text-right`}>{t('org.feedback_col_when', 'When')}</th>
                                    <th className={TH}><span className="sr-only">{t('org.feedback_col_conversation', 'Conversation')}</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {paged.map((item, i) => (
                                    <FeedbackRow key={item.id || i} item={item} open={open === item.id} onToggle={() => setOpen(open === item.id ? null : item.id)} />
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {totalPages > 1 && (
                    <div className="flex items-center justify-center gap-1.5 py-3">
                        <IconButton icon={ChevronLeft} size="sm" label={t('org.feedback_prev', 'Previous page')} onClick={() => setPageNum(Math.max(0, currentPage - 1))} disabled={currentPage === 0} />
                        <span className={cx('px-2 tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{currentPage + 1} / {totalPages}</span>
                        <IconButton icon={ChevronRight} size="sm" label={t('org.feedback_next', 'Next page')} onClick={() => setPageNum(Math.min(totalPages - 1, currentPage + 1))} disabled={currentPage >= totalPages - 1} />
                    </div>
                )}
            </section>
        </div>
    );
}
