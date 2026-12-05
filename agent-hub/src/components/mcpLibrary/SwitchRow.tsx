import { useId } from 'react';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Switch } from '@/ui/fields';

interface SwitchRowProps {
    label: string;
    description?: string;
    checked: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
}

/**
 * An on/off setting with its name and what it does on the left and the kit's
 * switch on the right (the row the older Toggle drew with a label). The whole
 * row is the label, so a click on the words switches it too.
 */
export default function SwitchRow({ label, description, checked, onChange, disabled }: SwitchRowProps) {
    const id = useId();
    const switchId = useId();
    return (
        <label htmlFor={switchId} className={cx('flex items-start justify-between gap-4', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
            <span className="min-w-0">
                <span id={id} className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</span>
                {description && <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</span>}
            </span>
            <Switch id={switchId} checked={checked} onChange={onChange} disabled={disabled} aria-labelledby={id} />
        </label>
    );
}
