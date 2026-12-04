import type { ReactNode } from 'react';
import { cx, TEXT_SM } from '@/ui/cx';
import { FIGURE, LABEL, PANEL_CARD } from '../kitClasses';
import { DeltaPill, type DeltaProps } from './DeltaPill';
import { MoreLink } from './MoreLink';

export interface KpiTileProps {
    label: string;
    value: ReactNode;
    delta?: DeltaProps;
    /** Mirrors the page-wide compare switch; the delta is hidden when off. */
    compare?: boolean;
    secondary: ReactNode;
    more?: { label: string; onClick: () => void };
    /** A sparkline or segment bar slot. */
    children?: ReactNode;
}

export function KpiTile({ label, value, delta, compare = true, secondary, more, children }: KpiTileProps) {
    return (
        <div className={cx(PANEL_CARD, 'min-w-0')}>
            <div className={LABEL}>{label}</div>
            <div className="flex flex-wrap items-baseline gap-2">
                <span className={FIGURE}>{value}</span>
                {delta && <DeltaPill {...delta} compare={compare} />}
            </div>
            {children}
            <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{secondary}</div>
            {more && <MoreLink label={more.label} onClick={more.onClick} />}
        </div>
    );
}
