import type { ReactNode } from 'react';
import { Infinity as InfIcon } from 'lucide-react';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface StatRowProps {
    label: ReactNode;
    value?: number | string | null;
    hint?: ReactNode;
    unit?: string;
}

export function StatRow({ label, value, hint, unit = '' }: StatRowProps) {
    const unlimited = value == null;
    const display = unlimited
        ? <InfIcon className="-mt-px inline size-3.5" />
        : (unit === '€' ? `€${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : `${Number(value).toLocaleString()}${unit}`);
    return (
        <div className={cx('flex items-center justify-between gap-2 py-0.5', TEXT_SM)}>
            <span className="truncate text-[var(--ui-text-muted)]">{label}</span>
            <span className="font-semibold tabular-nums text-[var(--ui-text)]">{display}</span>
            {hint && <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{hint}</span>}
        </div>
    );
}

interface StatGridProps {
    children?: ReactNode;
    className?: string;
}

export function StatGrid({ children, className = '' }: StatGridProps) {
    return <div className={cx('grid grid-cols-2 gap-x-4 gap-y-0.5', className)}>{children}</div>;
}
