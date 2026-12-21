import { CircleCheck, CircleSlash, CircleX, Hourglass, Loader2, TriangleAlert } from 'lucide-react';
import type { RunTone } from './runOutcome';

const ICONS = {
    partial: { Icon: TriangleAlert, cls: 'text-[var(--warning-ink)]' },
    success: { Icon: CircleCheck, cls: 'text-[var(--success)]' },
    error: { Icon: CircleX, cls: 'text-[var(--error)]' },
    waiting: { Icon: Hourglass, cls: 'text-[var(--warning)]' },
    running: { Icon: Loader2, cls: 'text-[var(--accent-primary)] animate-spin' },
    neutral: { Icon: CircleSlash, cls: 'text-[var(--text-tertiary)]' },
} as const;

/** The run's status as one icon: the list row and the detail header. */
export default function RunStatusIcon({ tone, size = 16 }: { tone: RunTone; size?: number }) {
    const { Icon, cls } = ICONS[tone] || ICONS.neutral;
    return <Icon size={size} aria-hidden data-tone={tone} className={`shrink-0 ${cls}`} />;
}

const BAR_CLS: Record<string, string> = {
    success: 'bg-[var(--success)]',
    pinned: 'bg-[var(--success)]',
    partial: 'bg-[var(--warning)]',
    handled_error: 'bg-[var(--warning)]',
    skipped: 'bg-[var(--border-default)]',
    error: 'bg-[var(--error)]',
    failed: 'bg-[var(--error)]',
    waiting: 'bg-[var(--warning)]',
    awaiting_approval: 'bg-[var(--warning)]',
    awaiting_form: 'bg-[var(--warning)]',
    awaiting_time: 'bg-[var(--warning)]',
    awaiting_callback: 'bg-[var(--warning)]',
    awaiting_confirm: 'bg-[var(--warning)]',
    running: 'bg-[var(--accent-primary)]',
};

// Long flows must leave room for the row actions. A short strip of
// contiguous groups keeps errors and waits visible, even in a 500-step run.
function strip(statuses: string[]): string[] {
    const size = 8;
    if (statuses.length <= size) return statuses;
    return Array.from({ length: size }, (_, i) => {
        const batch = statuses.slice(Math.floor(i * statuses.length / size), Math.floor((i + 1) * statuses.length / size));
        return batch.find(s => s === 'error' || s === 'failed')
            || batch.find(s => s.startsWith('awaiting') || s === 'waiting' || s === 'running')
            || batch.find(s => s === 'partial' || s === 'handled_error')
            || batch[batch.length - 1];
    });
}

/** One small bar per step or group of steps, coloured by outcome. */
export function StepBars({ statuses }: { statuses: string[] }) {
    if (!statuses.length) return null;
    return (
        <span className="inline-flex gap-0.5 shrink-0" aria-hidden>
            {strip(statuses).map((s, i) => (
                // Bars have no identity beyond their position.
                <span key={i} data-bar={s} className={`w-2.5 h-1 rounded-sm ${BAR_CLS[s] || 'bg-[var(--bg-tertiary)]'}`} />
            ))}
        </span>
    );
}
