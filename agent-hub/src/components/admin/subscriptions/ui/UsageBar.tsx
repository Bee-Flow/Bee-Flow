import { Infinity as InfIcon } from 'lucide-react';
import { cx, TEXT_SM } from '@/ui/cx';

interface UsageBarProps {
    label: string;
    current?: number | null;
    limit?: number | null;
    unit?: string;
}

export function UsageBar({ label, current = 0, limit, unit = '' }: UsageBarProps) {
    const isUnlimited = limit == null;
    const pct = !isUnlimited && limit > 0 ? Math.min(100, Math.round((current || 0) / limit * 100)) : 0;
    const barColor = pct >= 90 ? 'bg-[var(--ui-danger)]' : pct >= 70 ? 'bg-[var(--ui-warning)]' : 'bg-[var(--ui-success)]';
    const txtColor = pct >= 90 ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]';

    const fmtNum = (n: unknown) => (typeof n === 'number' ? n.toLocaleString() : '0');

    return (
        <div className="mb-3">
            <div className={cx('mb-1 flex items-center justify-between gap-2', TEXT_SM)}>
                <span className="text-[var(--ui-text)]">{label}</span>
                <span className={cx('tabular-nums', txtColor)}>
                    {fmtNum(current || 0)}{unit}{' / '}
                    {isUnlimited ? <InfIcon className="-mt-px inline size-3" /> : <>{fmtNum(limit)}{unit} ({pct}%)</>}
                </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--ui-bg-subtle)]">
                <div className={`h-full ${barColor}`} style={{ width: isUnlimited ? '0%' : `${pct}%` }} />
            </div>
        </div>
    );
}
