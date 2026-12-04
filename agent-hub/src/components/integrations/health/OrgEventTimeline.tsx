import { RefreshCw } from 'lucide-react';
import React, { useState } from 'react';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { sevMeta, labelFor, summarize, SEVERITY_IDS, SEVERITY_META } from './healthMeta';
import { useTranslation } from '@/hooks/useTranslation';
import { integrationsAdminKeys, useOrgEventTimelineQuery } from '@/api/queries/integrationsAdmin';
import type { HealthEvent } from './healthMeta';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface OrgEventTimelineProps {
    orgId: string;
}

/**
 * OrgEventTimeline — keyset-paginated connector-health audit trail for one org.
 * Structure mirrors SupportStudio/AuditTab.jsx (severity filter + Load more).
 *
 * Privacy: rows render labelFor(code) + summarize(event) — only whitelisted
 * meta keys, never the raw meta payload. No export button.
 */
export default function OrgEventTimeline({ orgId }: OrgEventTimelineProps) {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const [severity, setSeverity] = useState('');
    const timeline = useOrgEventTimelineQuery<HealthEvent>(orgId, severity);
    const events: HealthEvent[] = timeline.data?.events ?? [];
    // A failed "load more" ends the trail: no button to try again, like the failure it replaces.
    const nextCursor: string | null = timeline.isError ? null : (timeline.data?.nextCursor ?? null);
    const loading = timeline.isFetching;
    const fetchPage = (cursor: string | null) => {
        if (cursor) void timeline.fetchNextPage();
        else {
            // Refresh starts again from the first page; the rows on screen stay until it lands.
            const key = integrationsAdminKeys.orgEvents(orgId, severity);
            queryClient.setQueryData<InfiniteData<unknown>>(key, (d) => d && { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) });
            void timeline.refetch();
        }
    };

    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-end gap-2">
                <label className="flex flex-col gap-1">
                    <span className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('admin.ch_severity', 'Severity')}
                    </span>
                    <Select
                        value={severity}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setSeverity(e.target.value)}
                    >
                        <option value="">{t('admin.ch_sev_all', 'All severities')}</option>
                        {SEVERITY_IDS.map((s: string) => (
                            <option key={s} value={s}>{t(SEVERITY_META[s].labelKey, SEVERITY_META[s].fallback)}</option>
                        ))}
                    </Select>
                </label>
                <Button variant="secondary" onClick={() => fetchPage(null)}>
                    <RefreshCw className={cx('size-4', loading && 'animate-spin')} aria-hidden="true" />
                    {t('admin.ch_refresh', 'Refresh')}
                </Button>
            </div>

            <div className="divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
                {events.length === 0 && !loading && (
                    <div className={cx('p-6 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('admin.ch_no_events', 'No events recorded yet.')}
                    </div>
                )}
                {events.map((ev: HealthEvent) => {
                    const sm = sevMeta(ev.severity);
                    const Icon = sm.Icon;
                    const summary = summarize(ev);
                    return (
                        <div key={ev.id} className="flex items-start gap-3 px-4 py-2.5">
                            <span className={`mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-full border shrink-0 ${sm.chip}`}>
                                <Icon size={13} style={{ color: sm.color }} />
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{labelFor(ev.code)}</span>
                                    <span className={cx('rounded border px-1.5 py-0.5', TEXT_XS, sm.chip)}>
                                        {t(sm.labelKey, sm.fallback)}
                                    </span>
                                    {summary && <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>· {summary}</span>}
                                </div>
                                <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
                                    {ev.createdAt ? new Date(ev.createdAt).toLocaleString() : ''}
                                    {ev.actorKind ? ` · ${ev.actorKind}` : ''}
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>

            {nextCursor && (
                <div className="flex justify-center">
                    <Button variant="secondary" size="sm" onClick={() => fetchPage(nextCursor)} disabled={loading}>
                        {loading ? t('admin.ch_loading_short', 'Loading…') : t('admin.ch_load_more', 'Load more')}
                    </Button>
                </div>
            )}
        </div>
    );
}
