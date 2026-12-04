// An on/off setting as a row of a SettingsList: the label (14 px medium) and
// one line of hint on the left, the kit's Switch on the right. The whole row is
// a <label>, so a click on the words flips the switch as it did with the older
// Toggle row; the switch takes its name from the label alone.
import { useId, type ReactNode } from 'react';
import { SettingRow } from '@/components/shared/SettingsList';
import { Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface SwitchSettingProps {
    label: ReactNode;
    hint?: ReactNode;
    checked: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
}

export function SwitchSetting({ label, hint, checked, onChange, disabled }: SwitchSettingProps) {
    const labelId = useId();
    // The kit's Switch passes extra attributes through to its button; the id lets the row's <label> point at it.
    const switchAttrs = { id: `${labelId}-switch` };
    return (
        <label htmlFor={switchAttrs.id} className={cx('block', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
            <SettingRow
                inline
                label={label}
                lead={(
                    <span className="block min-w-0">
                        <span id={labelId} className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</span>
                        {hint ? <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</span> : null}
                    </span>
                )}
            >
                <Switch {...switchAttrs} checked={checked} onChange={onChange} disabled={disabled} aria-labelledby={labelId} />
            </SettingRow>
        </label>
    );
}
