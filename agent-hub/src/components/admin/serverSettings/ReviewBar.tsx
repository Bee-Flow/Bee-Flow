import { ArrowRight, ChevronDown, RotateCw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { BasicState } from './useBasicSettings';
import { formatValue } from './values';

function Impact({ change }: { change: BasicState['changes'][number] }) {
    const { t } = useTranslation();
    const { row, value, restart } = change;
    if (row.pending && !restart) return <span>{t('server_settings.basic.cancel_pending')}</span>;
    if (restart) return <span className="text-[var(--ui-warning)]">{t('server_settings.waiting')}</span>;
    if (value !== null) return null;
    const source = t(row.environment === null && !row.invalidEnvironment ? 'server_settings.source.default' : 'server_settings.source.installation');
    return <span className="text-[var(--ui-text-muted)]">{t('server_settings.basic.reset_to', { source })}</span>;
}

function ReviewChanges({ state }: { state: BasicState }) {
    const { t, resolvedLocale } = useTranslation();
    return (
        <ul className="m-0 max-h-[30dvh] list-none divide-y divide-[var(--ui-border)] overflow-auto p-0">
            {state.changes.map(change => {
                const { row, before, after } = change;
                return (
                    <li key={row.name} className={cx('flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2', TEXT_SM)}>
                        <span>{t('server_settings.var.' + row.name)}</span>
                        <span className="flex flex-wrap items-center gap-1.5 tabular-nums">
                            <span className="text-[var(--ui-text-muted)]">{formatValue(row, before, t, resolvedLocale)}</span>
                            <ArrowRight className="size-3.5" aria-hidden="true" />
                            <span className="sr-only">{t('server_settings.basic.to')}</span>
                            <strong className="font-medium">{formatValue(row, after, t, resolvedLocale)}</strong>
                            <Impact change={change} />
                        </span>
                    </li>
                );
            })}
        </ul>
    );
}

function feedbackKey(changes: BasicState['changes'], restarts: number) {
    if (restarts === changes.length) return 'server_settings.restart_hint';
    if (restarts) return 'server_settings.basic.partial_restart';
    if (changes.every(c => c.row.pending)) return 'server_settings.cancel_pending';
    return 'server_settings.next_use';
}

export function ReviewBar({ state }: { state: BasicState }) {
    const { t } = useTranslation();
    const { changes, busy, review, conflict } = state;
    const count = changes.length;
    const restarts = changes.filter(c => c.restart).length;
    return (
        <div className="sticky bottom-0 z-10 space-y-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-4 py-3 shadow-sm">
            {conflict ? <Banner tone="warning" message={t(review === 'failed' ? 'server_settings.refresh_error' : 'server_settings.basic.conflict')}
                action={<Button size="sm" onClick={state.compare} busy={busy}>{t('server_settings.basic.compare')}</Button>} />
                : state.failed && <Banner tone="danger" message={t('server_settings.save_error')} />}
            {review === 'review' && !conflict && <Banner message={t('server_settings.review')} />}
            <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-[min(100%,17rem)] flex-1 space-y-1">
                    <details key={review} className="group" open={review === 'review' || undefined}>
                        <summary className={cx('flex w-fit cursor-pointer list-none items-center gap-1 rounded font-medium', FOCUS_RING, TEXT_MD)}>
                            {t(count === 1 ? 'server_settings.basic.change' : 'server_settings.basic.changes', { count })}
                            <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
                        </summary>
                        <ReviewChanges state={state} />
                    </details>
                    <p className={cx('flex items-start gap-1 text-[var(--ui-text-muted)]', TEXT_SM)} role="status">
                        {restarts > 0 && <RotateCw aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />}
                        {t(feedbackKey(changes, restarts))}
                    </p>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <Button variant="ghost" disabled={busy} onClick={state.discard}>{t('server_settings.basic.discard')}</Button>
                    <Button variant="primary" busy={busy} disabled={conflict || busy} onClick={state.submit}>
                        {t('server_settings.basic.save')}
                    </Button>
                </div>
            </div>
        </div>
    );
}
