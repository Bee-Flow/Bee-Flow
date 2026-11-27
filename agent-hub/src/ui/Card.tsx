import type React from 'react';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from './cx';

/**
 * Card: only in grids of things you pick (templates with a preview, agents,
 * projects), never for a list of one item and never inside another card.
 * Either a border or a tinted background, never a shadow as well.
 *
 * With `onSelect` the whole card is one button.
 */
interface CardProps {
    title: string;
    description?: string;
    /** A preview or an icon tile above the title. */
    media?: React.ReactNode;
    /** Below the description: tags, a status, a member count. */
    footer?: React.ReactNode;
    tone?: 'outline' | 'tinted';
    selected?: boolean;
    onSelect?: () => void;
}

export function Card({ title, description, media, footer, tone = 'outline', selected = false, onSelect }: CardProps) {
    const shell = cx(
        'flex w-full min-w-0 flex-col gap-2 rounded-[var(--ui-radius-lg)] p-4 text-left transition-colors',
        tone === 'outline'
            ? 'border bg-[var(--ui-bg-surface)]'
            : 'border border-transparent bg-[var(--ui-bg-subtle)]',
        selected ? 'border-[var(--ui-text)]' : tone === 'outline' && 'border-[var(--ui-border)]',
        onSelect && 'cursor-pointer hover:border-[var(--ui-border-strong)]',
        onSelect && FOCUS_RING,
    );
    const body = (
        <>
            {media}
            <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</span>
            {description && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</span>}
            {footer && <span className="mt-auto flex flex-wrap items-center gap-2 pt-1">{footer}</span>}
        </>
    );
    if (onSelect) {
        return <button type="button" aria-pressed={selected} onClick={onSelect} className={shell}>{body}</button>;
    }
    return <div className={shell}>{body}</div>;
}
