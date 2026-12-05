import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { ALERT_ERROR } from '@/components/mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { Empty } from '../../monitoring/shared/SvgAreaChart';
import { HEADING } from './text';
import type { AsyncCardProps, CardProps, ErrorNoteProps, SkeletonProps } from './ui.types';

/**
 * Card: a titled block of the dashboard on the surface, a 1 px border and flat
 * (no drop); its title is a 16 px heading (an h3 under the section's h2). The
 * icon prop is accepted for the callers' sake and not drawn: the card carries
 * a title, not a tinted glyph.
 */
export function Card({ title, children, action }: CardProps) {
    return (
        <section
            aria-label={typeof title === 'string' ? title : undefined}
            className="flex min-w-0 flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4"
        >
            {(title || action) && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    {title && <h3 className={`${HEADING} min-w-0 flex-1 truncate`}>{title}</h3>}
                    {action && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{action}</div>}
                </div>
            )}
            {children}
        </section>
    );
}

/**
 * A card whose data failed to load.
 *
 * This exists because the previous dashboard rendered upstream failures as an
 * ordinary empty table — which is how a hard 400 on every "Top pages" request
 * went unnoticed. An empty state must mean "no data", never "we broke".
 */
export function ErrorNote({ message, onRetry, compact = false }: ErrorNoteProps) {
    const { t } = useTranslation();
    return (
        <div role="alert" className={`${ALERT_ERROR} ${compact ? '' : 'px-4 py-3'}`}>
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="flex-1 self-center break-words">{message}</span>
            {onRetry && (
                <Button
                    variant="ghost"
                    size="sm"
                    icon={RefreshCw}
                    onClick={onRetry}
                    title={t('cms_site.analytics.common.retry', 'Retry')}
                    className="shrink-0 text-[var(--ui-danger)]"
                >
                    {t('cms_site.analytics.common.retry', 'Retry')}
                </Button>
            )}
        </div>
    );
}

/** A pulsing placeholder of the given height (the height is the layout's, hence inline). */
export function Skeleton({ height = 80 }: SkeletonProps) {
    return <div aria-hidden="true" className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] motion-safe:animate-pulse" style={{ height }} />;
}

/**
 * Wraps a section body in the three states every panel needs. Keeps each
 * section from re-implementing loading/error/empty inconsistently.
 */
export function AsyncCard({ title, icon, loading, error, onRetry, isEmpty, emptyText, children, right, height = 120 }: AsyncCardProps) {
    const { t } = useTranslation();
    let body;
    if (loading) body = <Skeleton height={height} />;
    else if (error) body = <ErrorNote message={error} onRetry={onRetry} compact />;
    else if (isEmpty) body = <Empty text={emptyText || t('cms_site.analytics.common.no_data', 'No data')} />;
    else body = children;
    return <Card title={title} icon={icon} action={right}>{body}</Card>;
}
