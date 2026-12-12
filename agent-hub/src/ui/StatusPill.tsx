import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_XS } from './cx';

/**
 * StatusPill: a dot plus a word, the same colours everywhere. The word is in
 * the text colour (readable in every theme); the dot carries the status
 * colour. `detail` adds the step of a running item ("Transcribing, about
 * 3 min left").
 */
type Status = 'running' | 'waiting' | 'done' | 'failed' | 'paused' | 'draft';

const DOT: Record<Status, string> = {
    running: 'bg-[var(--ui-accent)] motion-safe:animate-pulse',
    waiting: 'bg-[var(--ui-warning)]',
    done: 'bg-[var(--ui-success)]',
    failed: 'bg-[var(--ui-danger)]',
    paused: 'bg-[var(--ui-text-subtle)]',
    draft: 'border border-[var(--ui-text-subtle)] bg-transparent',
};

const WORD: Record<Status, [key: string, english: string]> = {
    running: ['ui_kit.status.running', 'Running'],
    waiting: ['ui_kit.status.waiting', 'Waiting for you'],
    done: ['ui_kit.status.done', 'Done'],
    failed: ['ui_kit.status.failed', 'Failed'],
    paused: ['ui_kit.status.paused', 'Paused'],
    draft: ['ui_kit.status.draft', 'Draft'],
};

interface StatusPillProps {
    status: Status;
    detail?: string;
    /** The word, for an item that names its own states (a test: Passed, Not run); the dot keeps the status colour. */
    label?: string;
    className?: string;
}

export function StatusPill({ status, detail, label, className }: StatusPillProps) {
    const { t } = useTranslation();
    const [key, english] = WORD[status];
    return (
        <span
            data-status={status}
            className={cx(
                'inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium text-[var(--ui-text)]',
                TEXT_XS,
                className,
            )}
        >
            <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', DOT[status])} />
            <span className="truncate">
                {label ?? t(key, english)}
                {detail ? <span className="font-normal text-[var(--ui-text-muted)]">{` · ${detail}`}</span> : null}
            </span>
        </span>
    );
}
