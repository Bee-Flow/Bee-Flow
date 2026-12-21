import type React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, TEXT_MD, TEXT_XS } from './cx';

/**
 * ListRow: chats, meetings, documents, assignments, search results and
 * notifications. A type icon, the title (14/500), one meta line
 * (kind · home · date), on the right a status pill or avatars, and a menu
 * that appears on hover and is always visible on a touch screen.
 *
 * The whole row is the click target: the title is the real button (or link)
 * and stretches over the row, so the menu next to it stays a separate control.
 */
interface ListRowProps {
    icon?: LucideIcon;
    title: string;
    /** Keep longer names legible when row actions leave little space. */
    wrapTitle?: boolean;
    meta?: string;
    /** A status pill, avatars or a date on the right. */
    trailing?: React.ReactNode;
    /** A Menu for this row's actions. */
    menu?: React.ReactNode;
    selected?: boolean;
    /** Opens the item. Give `href` instead for a real link. */
    onOpen?: () => void;
    href?: string;
}

export function ListRow({ icon: Icon, title, wrapTitle = false, meta, trailing, menu, selected = false, onOpen, href }: ListRowProps) {
    const target = cx(
        wrapTitle ? 'line-clamp-3 break-words' : 'block truncate',
        'min-w-0 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-[\'\']',
        'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
        TEXT_MD,
    );
    return (
        <div
            data-selected={selected || undefined}
            className={cx(
                'group relative flex items-center gap-3 rounded-[var(--ui-radius-md)] px-3 transition-colors',
                meta ? 'min-h-[var(--ui-height-row-2)]' : 'min-h-[var(--ui-height-row)]',
                selected ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]',
            )}
        >
            {Icon && <Icon aria-hidden="true" className="size-5 shrink-0 text-[var(--ui-text-muted)]" />}
            <div className="flex min-w-0 flex-1 flex-col py-2">
                {href ? (
                    <a href={href} aria-current={selected ? 'page' : undefined} className={target}>{title}</a>
                ) : (
                    <button type="button" onClick={onOpen} aria-current={selected ? 'true' : undefined} className={target}>{title}</button>
                )}
                {meta && <span data-row-meta="" className={cx('truncate text-[var(--ui-text-subtle)]', TEXT_XS)}>{meta}</span>}
            </div>
            {trailing && <div className="relative z-10 flex shrink-0 items-center gap-2">{trailing}</div>}
            {menu && (
                <div className="relative z-10 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
                    {menu}
                </div>
            )}
        </div>
    );
}
