import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface StatTileProps {
    label: string;
    value?: string | number | null;
    hint?: React.ReactNode;
    testId?: string;
}

/**
 * One number with its name — the KPI tile. The whole tile is labelled for a
 * screen reader ("Responses in this period: 86"), the number is tabular so a
 * row of tiles lines up. Kit dialect: a 1 px border on the surface, no
 * shadow, the card radius; name 13 px muted, hint 12 px subtle.
 */
export default function StatTile({ label, value, hint = null, testId }: StatTileProps) {
    const text = value === null || value === undefined ? '—' : String(value);
    return (
        <div
            className="min-w-0 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4"
            aria-label={`${label}: ${text}`}
            data-testid={testId}
        >
            <div className="truncate text-[length:var(--ui-text-2xl)] leading-[var(--ui-leading-2xl)] font-semibold tabular-nums text-[var(--ui-text)]">{text}</div>
            <div className={cx(TEXT_SM, 'mt-1 text-[var(--ui-text-muted)]')}>{label}</div>
            {hint && <div className={cx(TEXT_XS, 'mt-0.5 text-[var(--ui-text-subtle)]')}>{hint}</div>}
        </div>
    );
}
