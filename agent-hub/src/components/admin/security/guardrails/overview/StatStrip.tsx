import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

interface StatProps {
    label: ReactNode;
    value: ReactNode;
    tone?: 'rose' | 'amber' | 'green';
    onClick?: () => void;
    title?: string;
}

/**
 * One tile. Shape copied from connectorHealth/ConnectorHealthPanel's `Stat` so
 * the two admin overviews read as the same product.
 */
function Stat({ label, value, tone, onClick, title }: StatProps) {
    const toneText = tone === 'rose' ? 'text-[var(--ui-danger)]'
        : tone === 'amber' ? 'text-[var(--ui-warning)]'
            : tone === 'green' ? 'text-[var(--ui-success)]'
                : 'text-[var(--ui-text)]';
    const Wrapper = onClick ? 'button' : 'div';
    return (
        <Wrapper
            type={onClick ? 'button' : undefined}
            onClick={onClick}
            title={title}
            className={cx(
                'min-w-[120px] flex-1 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-4 py-3 text-left',
                onClick && cx('cursor-pointer transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING),
            )}
        >
            <div className={cx('text-[length:var(--ui-text-2xl)] leading-[var(--ui-leading-2xl)] font-semibold tabular-nums', toneText)}>{value}</div>
            <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{label}</div>
        </Wrapper>
    );
}

interface StatStripProps {
    rules: ReactNode;
    collections: ReactNode;
    orgsBound: number;
    orgsTotal: number;
    staleRefs?: unknown[];
    onShowStale?: () => void;
}

/**
 * The console's answer to "is anything wrong here" without opening a tab.
 *
 * The stale-reference tile is the one that earns its place: a deleted
 * collection still leaves ids behind in every org that referenced it, the
 * shield keeps resolving with fewer rules, and nothing anywhere says so today.
 */
const StatStrip = ({ rules, collections, orgsBound, orgsTotal, staleRefs, onShowStale }: StatStripProps) => {
    const { t } = useTranslation();
    const staleCount = staleRefs?.length || 0;

    return (
        <div className="flex flex-wrap gap-3">
            <Stat label={t('admin.gr_stat_rules', 'Rules')} value={rules} />
            <Stat label={t('admin.gr_stat_collections', 'Collections')} value={collections} />
            <Stat
                label={t('admin.gr_stat_orgs_protected', 'Orgs protected')}
                value={orgsTotal > 0 ? `${orgsBound}/${orgsTotal}` : '—'}
                tone={orgsTotal > 0 && orgsBound === 0 ? 'amber' : undefined}
            />
            <Stat
                label={t('admin.gr_stat_stale', 'Stale references')}
                value={staleCount}
                tone={staleCount > 0 ? 'rose' : 'green'}
                onClick={staleCount > 0 ? onShowStale : undefined}
                title={staleCount > 0
                    ? t('admin.gr_stat_stale_title', 'A configuration points at a rule or collection that no longer exists.')
                    : undefined}
            />
        </div>
    );
};

export default StatStrip;
