import React, { useId } from 'react';

import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Switch } from '@/ui/fields';

/**
 * One setting row inside a shared card: title, description, switch — plus
 * optional controls revealed underneath (the last check's mode picker).
 *
 * Replaces seven hand-rolled copies of the same markup. Each of those wrapped
 * a `<label>` around ONLY the switch track, with the title and description as
 * siblings — so the checkbox had no accessible name at all (a screen reader
 * announced seven anonymous checkboxes) and clicking the title did nothing.
 *
 * The switch is the kit's (a button with role="switch"), named by the title
 * through `aria-labelledby`. The title, the description and the switch sit in
 * one `<label>` drawn as `display: contents`, so a click anywhere on the text
 * flips the switch while the grid still lays the three out. The revealed
 * controls stay OUTSIDE that label: a control inside a label is invalid HTML
 * and a click on it would flip the switch. For the same reason a description
 * holds text only, never a link or a button.
 *
 * The title never truncates: these titles run to ~60 characters in Dutch,
 * and a truncated setting name is not a setting name.
 *
 * Rows draw a hairline above themselves except the first in their container,
 * so a card can stack them under its header without a double border.
 */

type RowIcon = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

/** The row frame, shared with rows that have no switch (a licence-locked one). */
export const ROW_CLASS = 'grid gap-x-4 gap-y-3 items-start px-4 py-4 border-t border-[var(--ui-border)] first:border-t-0';
export const ROW_COLS = {
    plain: 'grid-cols-[minmax(0,1fr)_auto]',
    icon: 'grid-cols-[16px_minmax(0,1fr)_auto]',
};
export const ROW_TITLE = cx('block m-0 font-medium text-[var(--ui-text)]', TEXT_MD);
export const ROW_DESC = cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM);

interface ToggleCardProps {
    Icon?: RowIcon;
    /** A plain string: it is also the switch's accessible name. */
    title: string;
    /** Text only (see above): it sits inside the row's label. */
    description?: React.ReactNode;
    /** A consequence worth a second look, in warning ink under the description. */
    note?: React.ReactNode;
    checked: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
    /** Revealed controls, drawn across the full width of the row. */
    children?: React.ReactNode;
    /** Extra classes on the row (a container with its own padding drops the row's). */
    className?: string;
}

function ToggleCard({
    Icon, title, description, note, checked, onChange, disabled = false, children, className,
}: ToggleCardProps) {
    const titleId = useId();
    return (
        <div className={cx(ROW_CLASS, Icon ? ROW_COLS.icon : ROW_COLS.plain, disabled && 'opacity-60', className)}>
            <label className={cx('contents', !disabled && 'cursor-pointer')}>
                {Icon && <Icon className="size-4 shrink-0 mt-0.5 text-[var(--ui-text-muted)]" aria-hidden="true" />}
                <span className="block min-w-0">
                    <span id={titleId} className={ROW_TITLE}>{title}</span>
                    {description != null && <span className={cx('block', ROW_DESC)}>{description}</span>}
                    {note != null && <span className={cx('block m-0 mt-1 text-[var(--warning-ink)]', TEXT_SM)}>{note}</span>}
                </span>
                <span className="flex h-5 items-center">
                    <Switch checked={checked} onChange={onChange} disabled={disabled} aria-labelledby={titleId} />
                </span>
            </label>
            {children != null && children !== false && <div className="col-span-full min-w-0">{children}</div>}
        </div>
    );
}

export default ToggleCard;
