import { LogOut } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useUiLocales } from '@/api/queries/settingsLocales';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import AvatarPicker from '../AvatarPicker';
import { roleLabel as roleLabelFor } from '../roleLabel';
import SecuritySection from '../SecuritySection';
import type { PreferencesUser, UiLocale } from '../PreferencesSection.types';

const NO_LOCALES: UiLocale[] = [];

interface AccountSectionProps {
    user?: PreferencesUser | null;
    onUpdateUser?: (patch: Partial<PreferencesUser>) => void;
    onLogout?: () => void;
    /** Opened from the old Security address: scroll to "Sign-in and security". */
    focusSecurity?: boolean;
}

/**
 * Settings → Account: who you are (photo, name, e-mail, role), the language,
 * and "Sign-in and security" (password, two-factor, security keys). The
 * profile is shown here once, not again in the section list.
 */
export default function AccountSection({ user, onUpdateUser, onLogout, focusSecurity = false }: AccountSectionProps) {
    const { t, locale, setLocale } = useTranslation();
    const languageId = useId();
    const [localUser, setLocalUser] = useState(user);
    const [prevUser, setPrevUser] = useState(user);
    if (prevUser !== user) {
        setPrevUser(user);
        if (user) setLocalUser(user);
    }
    const locales = useUiLocales<UiLocale>().data ?? NO_LOCALES;

    useEffect(() => {
        if (!focusSecurity) return undefined;
        // The security block loads its status first; look for its heading a moment later.
        const id = window.setTimeout(() => {
            document.getElementById('sign-in-security')?.scrollIntoView({ block: 'start' });
        }, 300);
        return () => window.clearTimeout(id);
    }, [focusSecurity]);

    const handleAvatarSaved = (avatar: string | null, avatarType: string | null) => {
        setLocalUser(prev => ({ ...prev, avatar, avatarType }));
        // The sidebar footer shows the same photo (BFSF-182).
        onUpdateUser?.({ avatar, avatarType });
    };

    const role = roleLabelFor(localUser?.orgRole || localUser?.role, t);

    return (
        <div className="space-y-8" data-testid="settings-account">
            <h2 className="text-lg font-semibold text-[var(--text-primary)] m-0">{t('member_settings.account', 'Account')}</h2>

            {localUser && (
                <section className="flex items-center gap-4" aria-label={t('member_settings.account', 'Account')}>
                    <AvatarPicker user={localUser} onSaved={handleAvatarSaved} />
                    <div className="min-w-0 flex-1">
                        <p className="m-0 truncate text-[15px] font-semibold text-[var(--text-primary)]">
                            {localUser.displayName || localUser.username}
                        </p>
                        {localUser.email && <p className="m-0 mt-0.5 truncate text-sm text-[var(--text-muted)]">{localUser.email}</p>}
                        {role && <p className="m-0 mt-0.5 text-sm text-[var(--text-muted)]" data-testid="account-role">{role}</p>}
                    </div>
                </section>
            )}

            {locales.length > 1 && (
                <section className="space-y-1.5">
                    <label htmlFor={languageId} className="block text-sm font-medium text-[var(--text-primary)]">
                        {t('member_settings.language', 'Language')}
                    </label>
                    <select
                        id={languageId}
                        value={locale}
                        onChange={e => setLocale(e.target.value)}
                        className="w-full sm:w-64 h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    >
                        {locales.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
                    </select>
                    <p className="m-0 text-sm text-[var(--text-muted)]">{t('member_settings.language_hint', 'Dates follow the language you choose.')}</p>
                </section>
            )}

            <SecuritySection />

            {onLogout && (
                <div className="border-t border-[var(--border-subtle)] pt-6">
                    <Button variant="ghost" icon={LogOut} onClick={onLogout}>
                        {t('member_settings.sign_out', 'Sign out')}
                    </Button>
                </div>
            )}
        </div>
    );
}
