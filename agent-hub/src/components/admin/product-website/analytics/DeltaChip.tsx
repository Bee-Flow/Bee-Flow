import type { ReactNode } from 'react';
import { cx, TEXT_XS } from '@/ui/cx';

interface DeltaChipProps {
    delta: number | null | undefined;
    display: ReactNode;
    title?: string;
    /** For a rate where lower is better (bounce, load time): down reads as good. */
    goodWhenDown?: boolean;
}

/**
 * The period comparison beside a KPI: an arrow and the change on the soft tone
 * of what it means (better, worse, unchanged). The meaning is in the arrow and
 * the words as well, never in the colour alone.
 */
export function DeltaChip({ delta, display, title, goodWhenDown = false }: DeltaChipProps) {
    if (delta == null) return null;
    const isGood = goodWhenDown ? delta < 0 : delta > 0;
    const tone = delta === 0
        ? 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]'
        : isGood ? 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]' : 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]';
    const arrow = delta > 0 ? '↑' : delta < 0 ? '↓' : '·';
    return (
        <span title={title} className={cx('inline-flex items-center gap-0.5 rounded-[var(--ui-radius-sm)] px-1.5 py-0.5 font-medium tabular-nums', tone, TEXT_XS)}>
            <span>{arrow}</span>{display}
        </span>
    );
}
