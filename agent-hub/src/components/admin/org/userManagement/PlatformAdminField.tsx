import { ServerCog } from 'lucide-react';
import { useState } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Switch } from '@/ui/fields';

/** The platform role that makes an account a platform admin (server: users.role). */
export const PLATFORM_ADMIN_ROLE = 'admin';

export interface PlatformAdminFieldProps {
    /** The platform role in the form right now. */
    role: string;
    /** The platform role the account had when the form opened ('' for a new account). */
    storedRole: string;
    /** Who the form is for, as the confirmation names them. */
    personName: string;
    /** The form edits the signed-in account itself. */
    isSelf: boolean;
    /** The server's reason for refusing the last save of this field, if any. */
    refusal?: string | null;
    onChange: (role: string) => void;
    t: TranslateFn;
}

type Pending = 'grant' | 'stepDown' | null;

/**
 * The platform administrator switch of the user form. Shown only to a platform
 * admin, the one caller the server lets set or clear the role.
 *
 * Turning it on asks first, naming the person. Turning it off for someone else
 * is immediate; for yourself it asks first, because it ends your own access
 * to the instance-wide settings. The server keeps the last active platform
 * admin and refuses the save (code last_platform_admin); `refusal` shows that
 * reason here.
 */
export default function PlatformAdminField({ role, storedRole, personName, isSelf, refusal, onChange, t }: PlatformAdminFieldProps) {
    const [pending, setPending] = useState<Pending>(null);
    const checked = role === PLATFORM_ADMIN_ROLE;
    // Turning it off gives back the role the account had, or the plain user role.
    const roleWhenOff = storedRole && storedRole !== PLATFORM_ADMIN_ROLE ? storedRole : 'user';
    const name = personName || t('admin_org.platform_admin_this_person', 'this person');

    const request = (next: boolean) => {
        if (next) setPending('grant');
        else if (isSelf) setPending('stepDown');
        else onChange(roleWhenOff);
    };
    const confirm = () => {
        onChange(pending === 'grant' ? PLATFORM_ADMIN_ROLE : roleWhenOff);
        setPending(null);
    };

    return (
        <section aria-labelledby="platform-admin-heading" className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] py-3">
            <div className="flex items-center gap-2 px-4">
                <ServerCog className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h4 id="platform-admin-heading" className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('admin_org.user_modal_server_access', 'Whole server')}
                </h4>
            </div>
            {/* The words are a <label> for the switch, so a click on them flips it, as the older Toggle row did. */}
            <div className="flex items-start justify-between gap-4 px-4 py-3">
                <label htmlFor="user-platform-admin" className="min-w-0 cursor-pointer">
                    <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('admin_org.user_modal_platform_admin', 'Platform administrator')}</span>
                    <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_org.user_modal_platform_admin_hint', 'Can change settings for the whole server and see every organisation.')}</span>
                </label>
                <Switch
                    id="user-platform-admin"
                    checked={checked}
                    onChange={request}
                    label={t('admin_org.user_modal_platform_admin', 'Platform administrator')}
                />
            </div>
            {refusal && (
                <p role="alert" className={cx('m-0 px-4 text-[var(--ui-danger)]', TEXT_SM)}>{refusal}</p>
            )}
            <ConfirmDialog
                open={pending === 'grant'}
                title={t('admin_org.platform_admin_grant_title', 'Make {name} a platform administrator?', { name })}
                description={t('admin_org.platform_admin_grant_desc', '{name} can change settings for the whole server and see every organisation.', { name })}
                confirmLabel={t('admin_org.platform_admin_grant_confirm', 'Make platform administrator')}
                cancelLabel={t('admin.sec_cancel', 'Cancel')}
                onConfirm={confirm}
                onCancel={() => setPending(null)}
            />
            <ConfirmDialog
                open={pending === 'stepDown'}
                title={t('admin_org.platform_admin_self_off_title', 'Give up your platform administrator rights?')}
                description={t('admin_org.platform_admin_self_off_desc', 'After saving you can no longer change settings for the whole server or see every organisation. Another platform administrator would have to give the rights back.')}
                confirmLabel={t('admin_org.platform_admin_self_off_confirm', 'Give them up')}
                cancelLabel={t('admin.sec_cancel', 'Cancel')}
                destructive
                onConfirm={confirm}
                onCancel={() => setPending(null)}
            />
        </section>
    );
}
