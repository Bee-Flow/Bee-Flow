import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';
import { formatDelta, type DeltaUnit } from './delta';

export interface DeltaProps {
    delta: number | null;
    unit: DeltaUnit;
    /** A fall is the good direction (cost, dormant seats). */
    goodWhenDown?: boolean;
}

export interface DeltaPillProps extends DeltaProps {
    /** Off hides the pill: the page-wide "Compare with previous period" switch. */
    compare: boolean;
}

const TONE = {
    good: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
    bad: 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]',
    neutral: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
};

export function DeltaPill({ delta, unit, goodWhenDown = false, compare }: DeltaPillProps) {
    const { t } = useTranslation();
    if (!compare) return null;
    const formatted = formatDelta(delta, unit, { same: t('usage.delta_same', 'same'), pts: t('usage.delta_pts', 'pts') });
    if (!formatted) return null;
    const { direction, text } = formatted;
    const tone = direction === 'same' ? TONE.neutral : (direction === 'down') === goodWhenDown ? TONE.good : TONE.bad;
    return (
        <span data-testid="delta-pill" className={cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] px-2 py-0.5 font-medium tabular-nums', TEXT_XS, tone)}>
            {text}
        </span>
    );
}
