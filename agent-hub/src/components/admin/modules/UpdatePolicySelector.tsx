import { useTranslation } from '@/hooks/useTranslation';
import type { UpdatePolicy } from '@/api/queries/modules.types';
import { cx, TEXT_XS } from '@/ui/cx';
import { Select } from '@/ui/fields';

export interface PolicyChange {
    channel: string;
    pin: string;
}

interface UpdatePolicySelectorProps {
    policy?: Partial<UpdatePolicy> | null;
    busy?: boolean;
    onChange: (policy: PolicyChange) => void;
}

// Compact channel/pin selector for an installed module's update policy.
// Rendered on the installed card footer and in the drawer's Versions tab.
// Defensive about missing data: a v1 hub / older server row has no policy,
// which reads as the defaults { channel: stable, pin: none }.
export default function UpdatePolicySelector({ policy, busy = false, onChange }: UpdatePolicySelectorProps) {
    const { t } = useTranslation();
    const channel = policy?.channel || 'stable';
    const pin = policy?.pin || 'none';

    return (
        <div className="flex items-center gap-2 flex-wrap" data-testid="update-policy-selector" onClick={(e) => e.stopPropagation()}>
            <span className={cx('font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>
                {t('modules.update_policy')}
            </span>
            <Select
                value={channel}
                disabled={busy}
                onChange={(e) => onChange({ channel: e.target.value, pin })}
                aria-label={t('modules.update_policy_channel')}
            >
                <option value="stable">{t('modules.channel_stable')}</option>
                <option value="beta">{t('modules.channel_beta')}</option>
            </Select>
            <Select
                value={pin}
                disabled={busy}
                onChange={(e) => onChange({ channel, pin: e.target.value })}
                aria-label={t('modules.update_policy_pin')}
            >
                <option value="none">{t('modules.pin_none')}</option>
                <option value="major">{t('modules.pin_major')}</option>
                <option value="minor">{t('modules.pin_minor')}</option>
            </Select>
        </div>
    );
}
