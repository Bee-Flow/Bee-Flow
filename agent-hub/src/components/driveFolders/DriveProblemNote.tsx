// A refusal from a drive, in words a person can act on: wait (a throttled drive, with the time), unlock, sign in
// again, ask the administrator, or try again. Neutral surface: the words carry it, not a colour.

import { AlertCircle } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { driveProblemOf, type DriveProblem, type DriveProvider } from '@/api/queries/driveFolders';
import { providerName } from './driveLook';
import { QUIET_ACTION } from './driveUi';

const CONNECTIONS_HREF = '/app/settings/integrations';

/** Codes whose sentence needs nothing but the provider's name. */
const SIMPLE: Readonly<Record<string, string>> = {
    drive_locked: 'documents_drives.problem.locked',
    drive_no_access: 'documents_drives.problem.gone',
    drive_connection_not_found: 'documents_drives.problem.gone',
    drive_provider_off: 'documents_drives.problem.provider_off',
    drive_own_not_allowed: 'documents_drives.problem.provider_off',
    drive_location_removed: 'documents_drives.problem.provider_off',
    drive_not_in_audience: 'documents_drives.problem.provider_off',
    drive_folder_encrypted: 'documents_drives.problem.encrypted',
    drive_shared_location_only: 'documents_drives.problem.shared_only',
    drive_unavailable: 'documents_drives.problem.unreachable',
    drive_unreachable: 'documents_drives.problem.unreachable',
    drive_address_refused: 'documents_drives.problem.address_refused',
    drive_file_too_large: 'documents_drives.problem.too_large',
};

/** The sentence for a problem; `at` is when it happened (for the throttled "until" time). */
function problemText(t: TranslateFn, p: DriveProblem, provider: DriveProvider, locale: string, at: number): string {
    const name = providerName(t, provider);
    if (p.code === 'drive_throttled') {
        const seconds = p.retryAfterSeconds ?? 10;
        const time = new Date(at + seconds * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        return t('documents_drives.problem.throttled', { provider: name, seconds, time });
    }
    if (p.code === 'drive_not_connected') {
        return t(p.reason === 'needs_reauth' ? 'documents_drives.problem.reauth' : 'documents_drives.problem.not_connected', { provider: name });
    }
    if (p.code && Object.hasOwn(SIMPLE, p.code)) return t(SIMPLE[p.code], { provider: name });
    return t('documents_drives.problem.generic', { message: p.message });
}

/** Does the problem send the person to Settings, Connections? */
function wantsConnections(p: DriveProblem): boolean {
    return p.code === 'drive_not_connected' || p.code === 'drive_integration_off';
}

interface Props {
    error: unknown;
    provider: DriveProvider;
    /** When the error happened (ms), for the throttled time. */
    at: number;
    onRetry?: () => void;
}

export default function DriveProblemNote({ error, provider, at, onRetry }: Props) {
    const { t, locale } = useTranslation();
    const problem = driveProblemOf(error);
    return (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2.5 text-[13px] leading-snug text-[var(--text-primary)]" data-problem={problem.code ?? 'error'}>
            <AlertCircle size={16} className="mt-px shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <p className="m-0">{problemText(t, problem, provider, locale, at)}</p>
                <div className="mt-1.5 flex flex-wrap gap-2 empty:hidden">
                    {wantsConnections(problem) && <a href={CONNECTIONS_HREF} className={QUIET_ACTION}>{t('documents_drives.problem.go_connections')}</a>}
                    {onRetry && <button type="button" className={QUIET_ACTION} onClick={onRetry}>{t('documents_drives.retry')}</button>}
                </div>
            </div>
        </div>
    );
}
