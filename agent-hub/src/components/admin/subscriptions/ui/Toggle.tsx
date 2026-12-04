import { useId } from 'react';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Checkbox as KitCheckbox, Switch } from '@/ui/fields';

// The console's switch: the kit's Switch (role="switch"), bare or in a row of
// its own (label and description on the left, the switch on the right, the
// whole row clickable), with the leading icon the console's labelled rows
// carry in front of the label. A row is a kit card unless `flat` (a row inside
// a card that already draws the frame).

interface ToggleProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled?: boolean;
    label?: ReactNode;
    description?: ReactNode;
    icon?: LucideIcon;
    /** The switch's name for a screen reader when it has no label of its own. */
    ariaLabel?: string;
    /** A row inside a card: no border of its own. */
    flat?: boolean;
}

export function Toggle({ checked, onChange, disabled = false, label, description, icon: Icon, ariaLabel, flat = false }: ToggleProps) {
    const titleId = useId();
    if (!label && !description) {
        return <Switch checked={checked} onChange={onChange} disabled={disabled} label={ariaLabel} />;
    }
    const named = !ariaLabel && label != null;
    return (
        <label
            className={cx(
                'flex items-center justify-between gap-4',
                flat ? 'py-3' : 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4',
                disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
            )}
        >
            <span className="min-w-0">
                {label != null && (
                    <span id={titleId} className={cx('flex items-center gap-2 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {Icon && <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />}
                        {label}
                    </span>
                )}
                {description != null && (
                    <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</span>
                )}
            </span>
            <Switch
                checked={checked}
                onChange={onChange}
                disabled={disabled}
                label={named ? undefined : ariaLabel}
                aria-labelledby={named ? titleId : undefined}
            />
        </label>
    );
}

interface CheckboxProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: ReactNode;
    disabled?: boolean;
}

export function Checkbox({ checked, onChange, label, disabled = false }: CheckboxProps) {
    return (
        <label className={cx('inline-flex items-center gap-2 text-[var(--ui-text)]', TEXT_MD, disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
            <KitCheckbox
                checked={checked}
                disabled={disabled}
                onChange={e => onChange(e.target.checked)}
            />
            <span>{label}</span>
        </label>
    );
}
