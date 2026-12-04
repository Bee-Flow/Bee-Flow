import { Check } from 'lucide-react';
import { cx, FOCUS_RING } from './cx';

/**
 * TaskCheckbox: the round tick in front of a task, the same in a list, on a board card and in Planning (member round
 * 2026-12-04: a square in My tasks, a ring in Planning, none on the board). A real checkbox, drawn round: an open
 * ring, and when done the primary ink with a tick. It is one text line high and centres in it, so it lines up with
 * the first line of the title next to it whatever the row's text size.
 *
 * `TaskCheckMark` is the same picture without the control, for a row that is itself a button (the status a
 * read-only list shows).
 */
const RING = 'size-4 rounded-full border-[1.5px] border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)]';
const DONE = 'border-[var(--ui-primary)] bg-[var(--ui-primary)]';
const LINE = 'relative inline-flex h-[1lh] shrink-0 items-center';

interface TaskCheckboxProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    /** What ticking does, for a screen reader ("Mark "Call the bank" as done"). */
    label: string;
    disabled?: boolean;
    className?: string;
}

export function TaskCheckbox({ checked, onChange, label, disabled, className }: TaskCheckboxProps) {
    return (
        <span className={cx(LINE, className)} data-task-checkbox="">
            <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={(e) => onChange(e.target.checked)}
                aria-label={label}
                className={cx(
                    'peer cursor-pointer appearance-none transition-colors duration-[var(--ui-motion-fast)]', RING,
                    'checked:border-[var(--ui-primary)] checked:bg-[var(--ui-primary)] enabled:hover:border-[var(--ui-text-muted)] disabled:cursor-not-allowed disabled:opacity-50',
                    FOCUS_RING,
                )}
            />
            <Check aria-hidden="true" strokeWidth={3.5} className="pointer-events-none absolute left-[3px] size-2.5 text-[var(--ui-on-primary)] opacity-0 peer-checked:opacity-100" />
        </span>
    );
}

/** The same ring or tick, as a picture only. */
export function TaskCheckMark({ done }: { done: boolean }) {
    return (
        <span aria-hidden="true" className={cx('grid shrink-0 place-items-center', RING, done && DONE)} data-task-check-mark="">
            {done && <Check strokeWidth={3.5} className="size-2.5 text-[var(--ui-on-primary)]" />}
        </span>
    );
}
