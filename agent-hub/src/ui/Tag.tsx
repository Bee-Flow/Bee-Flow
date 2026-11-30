import { cx, TEXT_XS } from './cx';

/**
 * Tag: a label on an item (client, move). Rectangular with a 6 px radius, so
 * it never looks like a filter chip. Not clickable: tags are filtered through
 * the Filter dropdown.
 */
interface TagProps {
    label: string;
    className?: string;
}

export function Tag({ label, className }: TagProps) {
    return (
        <span
            className={cx(
                'inline-flex max-w-full items-center rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 font-medium text-[var(--ui-text-muted)]',
                TEXT_XS,
                className,
            )}
        >
            <span className="truncate">{label}</span>
        </span>
    );
}
