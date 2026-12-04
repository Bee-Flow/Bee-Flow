import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';

interface PasswordSignInFieldProps {
    allowed: boolean;
    passwordSet: boolean;
    onChange: (allowed: boolean) => void;
    t: TranslateFn;
}

/**
 * In place of the password field for an account made by a work account
 * (Microsoft, Google): an administrator does not type that person's password,
 * they allow password sign-in for them. The person then chooses the password
 * themselves, always with two-step verification. Turning it off removes it.
 */
export default function PasswordSignInField({ allowed, passwordSet, onChange, t }: PasswordSignInFieldProps) {
    return (
        <div className="space-y-1 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4">
            <label className={cx('flex cursor-pointer items-center gap-2 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                <Checkbox checked={allowed} onChange={e => onChange(e.target.checked)} />
                {t('password_signin.admin_allow', 'Also allow sign-in with a password')}
            </label>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('password_signin.admin_hint', 'For a computer where the work account is not available. Always with two-step verification: the person sets it up and chooses the password in Settings › Security while signed in with their work account. Turning this off removes the password.')}
            </p>
            {allowed && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {passwordSet ? t('password_signin.admin_state_set', 'Set up by this person.') : t('password_signin.admin_state_not_set', 'Not set up yet.')}
                </p>
            )}
        </div>
    );
}
