import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { CODE, SECTION_HEADING, SECTION_HINT } from './SsoFormParts';

export const IDENTITY_SCOPES = ['openid', 'email', 'profile', 'User.Read'];
export const OPTIONAL_SCOPES = [
    'Mail.Read', 'Mail.Send', 'Calendars.ReadWrite', 'Files.ReadWrite', 'Contacts.ReadWrite',
    'OnlineMeetings.ReadWrite', 'OnlineMeetingTranscript.Read.All', 'OnlineMeetingRecording.Read.All', 'offline_access',
];

interface Props {
    selected: string[];
    onChange: (scopes: string[]) => void;
}

export default function MicrosoftLoginPermissions({ selected, onChange }: Props) {
    const { t } = useTranslation();
    const labels: Record<string, string> = {
        'Mail.Read': t('admin_security.sso_read_mail', 'Read email'),
        'Mail.Send': t('admin_security.sso_send_mail', 'Send email'),
        'Calendars.ReadWrite': t('admin_security.sso_calendar', 'Read and edit calendars'),
        'Files.ReadWrite': t('admin_security.sso_files', 'Read and edit files'),
        'Contacts.ReadWrite': t('admin_security.sso_contacts', 'Read and edit contacts'),
        'OnlineMeetings.ReadWrite': t('admin_security.sso_meetings', 'Read and edit online meetings'),
        'OnlineMeetingTranscript.Read.All': t('admin_security.sso_transcripts', 'Read meeting transcripts'),
        'OnlineMeetingRecording.Read.All': t('admin_security.sso_recordings', 'Read meeting recordings'),
        offline_access: t('admin_security.sso_offline', 'Keep access when signed out'),
    };
    return (
        <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0">
            <legend className={cx(SECTION_HEADING, 'p-0')}>{t('admin_security.sso_permissions', 'Sign-in permissions')}</legend>
            <p className={SECTION_HINT}>{t('admin_security.sso_permissions_hint', 'For Studio apps that only need a Microsoft login, choose Sign-in only. Bee Flow will read the user’s basic profile and email address.')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" aria-pressed={selected.length === 0} variant={selected.length === 0 ? 'primary' : 'secondary'} onClick={() => onChange([])}>
                    {t('admin_security.sso_identity_only', 'Sign-in only')}
                </Button>
                <Button size="sm" aria-pressed={selected.length === OPTIONAL_SCOPES.length} onClick={() => onChange(OPTIONAL_SCOPES)}>
                    {t('admin_security.sso_select_all', 'Select all')}
                </Button>
            </div>
            <div className="grid gap-x-4 sm:grid-cols-2">
                {OPTIONAL_SCOPES.map((scope) => (
                    <label key={scope} className={cx('flex cursor-pointer items-start gap-2 py-1.5 text-[var(--ui-text)]', TEXT_SM)}>
                        <Checkbox className="mt-0.5" checked={selected.includes(scope)}
                            onChange={(e) => onChange(e.target.checked ? [...selected, scope] : selected.filter((s) => s !== scope))} />
                        <span>{labels[scope]}
                            {scope.endsWith('.Read.All') && <span className="block text-[var(--ui-text-muted)]">{t('teams_setup.ui.needs_admin_consent')}</span>}
                        </span>
                    </label>
                ))}
            </div>
            <div className={cx('flex flex-wrap items-center gap-1 text-[var(--ui-text-muted)]', TEXT_SM)} aria-live="polite">
                {t('admin_security.sso_requested', 'Requested at sign-in')}
                {[...IDENTITY_SCOPES, ...selected].map((name) => <code key={name} className={cx(CODE, 'break-all')}>{name}</code>)}
            </div>
        </fieldset>
    );
}
