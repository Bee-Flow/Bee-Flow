import { ShieldCheck, ShieldOff } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Switch } from '@/ui/fields';

interface Props {
    enabled: boolean;
    onChange: (next: boolean) => void;
    readOnly?: boolean;
    t: TranslateFn;
}

const TITLE_ID = 'org-shield-enable-title';

/**
 * The one switch the Overview owns: the shield on or off for everyone.
 *
 * The switch is the kit's (role="switch"), named by the title through
 * `aria-labelledby`, because a label that only wrapped the track once left
 * screen readers announcing an anonymous checkbox. The icon, the title, the
 * On/Off word and the switch sit in one `<label>` drawn as `display:
 * contents`, so clicking the words toggles it like clicking the track does.
 * The description stays outside that label: a click on the explanation of a
 * switch that turns protection off for everyone must not flip it.
 */
export default function MasterSwitch({ enabled, onChange, readOnly = false, t }: Props) {
    const Icon = enabled ? ShieldCheck : ShieldOff;
    return (
        <div className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] px-4 py-4 grid grid-cols-[36px_minmax(0,1fr)_auto_auto] items-center gap-x-3">
            <label className={cx('contents', !readOnly && 'cursor-pointer')}>
                <span
                    aria-hidden="true"
                    className={cx(
                        'row-span-2 size-9 rounded-[var(--ui-radius-md)] grid place-items-center shrink-0',
                        enabled ? 'bg-[var(--ui-success-soft)] text-[var(--success-ink)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
                    )}
                >
                    <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <span id={TITLE_ID} className={cx('block font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('admin.shield_enable')}
                </span>
                <span
                    aria-hidden="true"
                    className={cx('row-span-2 font-medium', TEXT_SM, enabled ? 'text-[var(--success-ink)]' : 'text-[var(--ui-text-muted)]')}
                >
                    {enabled ? t('common.on', 'On') : t('common.off', 'Off')}
                </span>
                <span className="row-span-2 flex items-center">
                    <Switch checked={enabled} onChange={onChange} disabled={readOnly} aria-labelledby={TITLE_ID} />
                </span>
            </label>
            <p className={cx('col-start-2 m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('privacy_compliance.policy_scope',
                    'This policy applies to chats and agents in this organisation. Personal and platform rules may still apply when it is off.')}
            </p>
        </div>
    );
}
