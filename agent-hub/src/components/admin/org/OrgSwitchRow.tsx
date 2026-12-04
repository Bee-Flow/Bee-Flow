import { useId } from 'react';
import type { ReactNode } from 'react';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Switch } from '@/ui/fields';

interface OrgSwitchRowProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    /** What it switches: the switch's name, 14 px medium. */
    label: ReactNode;
    /** One or two sentences under the label, 13 px muted. */
    description?: ReactNode;
    disabled?: boolean;
    /** A row of a SettingsList: the list's row padding. Left out, the row has no padding of its own. */
    inList?: boolean;
    'data-testid'?: string;
}

/**
 * An on/off setting of the organisation's pages: the label and its description
 * on the left, the kit's Switch on the right. The whole row is the label, so a
 * click on the words moves the switch, as the older Toggle row did; the switch
 * is named by the label alone.
 */
export default function OrgSwitchRow({ checked, onChange, label, description, disabled = false, inList = false, ...rest }: OrgSwitchRowProps) {
    const labelId = useId();
    const switchId = useId();
    return (
        <label htmlFor={switchId} className={cx('flex items-center justify-between gap-4', inList && 'px-4 py-3.5', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
            <span className={cx('min-w-0', disabled && 'opacity-60')}>
                <span id={labelId} className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</span>
                {description != null && <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</span>}
            </span>
            <Switch id={switchId} checked={checked} onChange={onChange} disabled={disabled} aria-labelledby={labelId} data-testid={rest['data-testid']} />
        </label>
    );
}
