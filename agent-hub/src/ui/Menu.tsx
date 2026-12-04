import { Fragment, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, MoreHorizontal, type LucideIcon } from 'lucide-react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import { useTranslation } from '@/hooks/useTranslation';
import { Button, type ButtonSize, type ButtonVariant } from './Button';
import { IconButton } from './IconButton';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_XS } from './cx';

/**
 * Menu: the three-dot menu (or any icon trigger) with a short list of
 * actions. Opens below its trigger; the arrow keys move, Enter chooses,
 * Escape or a click outside closes, and the focus goes back to the trigger.
 * A destructive action ("Delete this meeting") lives here, in the danger
 * colour, never as a red link in the content. A choice between a few (the view
 * of a page) is a run of items with `checked`, under one group heading.
 *
 * With `button` the trigger is a labelled Button with a caret ("New chat"):
 * for the one action of a page that has a few kinds.
 */
export interface MenuItem {
    id: string;
    label: string;
    icon?: LucideIcon;
    /** Drawn in the icon's place when the item needs more than an icon (a file type, a thumbnail). */
    leading?: ReactNode;
    /** A quiet word at the end of the row ("3 versions"). */
    hint?: string;
    onSelect: () => void;
    danger?: boolean;
    disabled?: boolean;
    /** A heading the item sits under ("Advanced"); a run of items with the same group shares one. */
    group?: string;
    /** One of a choice (a view): the chosen one carries a tick, the others the room for it. */
    checked?: boolean;
}

interface MenuProps {
    items: readonly MenuItem[];
    /** The trigger's name and tooltip; "More" by default. */
    label?: string;
    icon?: LucideIcon;
    /** A labelled Button as the trigger instead of an icon; `label` is its text. */
    button?: { variant?: ButtonVariant; size?: ButtonSize };
    /** The icon trigger's size, as the IconButtons beside it in a tool row. */
    size?: 'md' | 'sm';
    disabled?: boolean;
    /** Which edge of the trigger the menu lines up with; 'right' by default (a menu at the end of a bar). */
    align?: 'left' | 'right';
}

export function Menu({ items, label, icon, button, size, disabled, align = 'right' }: MenuProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement | null>(null);
    const name = label ?? t('ui_kit.more', 'More');

    return (
        <>
            {button ? (
                <Button ref={anchorRef} variant={button.variant} size={button.size} icon={icon} disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
                    {name}
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
                </Button>
            ) : (
                <IconButton
                    ref={anchorRef}
                    icon={icon ?? MoreHorizontal}
                    label={name}
                    size={size}
                    disabled={disabled}
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={() => setOpen((was) => !was)}
                />
            )}
            <AnchoredMenu
                open={open}
                onClose={() => setOpen(false)}
                anchorRef={anchorRef}
                align={align}
                minWidth={200}
                role="menu"
                aria-label={name}
                className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-1 shadow-[var(--ui-shadow-float)]"
            >
                {items.map(({ id, label: text, icon: Icon, leading, hint, onSelect, danger, disabled, group, checked }, i) => (
                    <Fragment key={id}>
                    {group && group !== items[i - 1]?.group && (
                        <div role="presentation" className={cx('mt-1 border-t border-[var(--ui-border)] px-3 pb-1 pt-2 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{group}</div>
                    )}
                    <button
                        type="button"
                        role={checked === undefined ? 'menuitem' : 'menuitemradio'}
                        aria-checked={checked}
                        aria-label={hint ? `${text}, ${hint}` : undefined}
                        disabled={disabled}
                        // The trigger takes the focus before the action runs: a dialog the action opens
                        // then remembers the trigger (not this item, gone once the menu closes) as its opener.
                        onClick={() => { anchorRef.current?.focus(); setOpen(false); onSelect(); }}
                        className={cx(
                            'flex h-[var(--ui-height-nav)] w-full items-center gap-2 rounded-[var(--ui-radius-md)] px-3 text-left',
                            'enabled:hover:bg-[var(--ui-bg-subtle)] focus-visible:bg-[var(--ui-bg-subtle)] disabled:opacity-50',
                            // The app's one focus ring, as on the tiles of a menu: a grey band alone is easily missed.
                            FOCUS_RING_INSET,
                            danger ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text)]',
                            TEXT_MD,
                        )}
                    >
                        {leading ?? (Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />)}
                        <span className="min-w-0 flex-1 truncate" title={text}>{text}</span>
                        {hint && <span className={cx('shrink-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{hint}</span>}
                        {checked && <Check aria-hidden="true" className="size-4 shrink-0" />}
                    </button>
                    </Fragment>
                ))}
            </AnchoredMenu>
        </>
    );
}
