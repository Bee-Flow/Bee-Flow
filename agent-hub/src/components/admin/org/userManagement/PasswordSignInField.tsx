import type { TranslateFn } from '@/hooks/useTranslation';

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
        <div className="p-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-primary)] space-y-1">
            <label className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <input type="checkbox" checked={allowed} onChange={e => onChange(e.target.checked)} />
                {t('password_signin.admin_allow', 'Also allow sign-in with a password')}
            </label>
            <p className="text-xs text-[var(--text-muted)]">
                {t('password_signin.admin_hint', 'For a computer where the work account is not available. Always with two-step verification: the person sets it up and chooses the password in Settings › Security while signed in with their work account. Turning this off removes the password.')}
            </p>
            {allowed && (
                <p className="text-xs text-[var(--text-secondary)]">
                    {passwordSet ? t('password_signin.admin_state_set', 'Set up by this person.') : t('password_signin.admin_state_not_set', 'Not set up yet.')}
                </p>
            )}
        </div>
    );
}
