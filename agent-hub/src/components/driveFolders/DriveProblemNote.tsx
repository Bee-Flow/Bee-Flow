// A refusal from a drive, in words a person can act on: wait (a throttled drive, with the time), unlock, sign in
// again, ask the administrator, or try again. Neutral surface: the words carry it, not a colour.

import { AlertCircle } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { driveProblemOf, type DriveProblem, type DriveProvider } from '@/api/queries/driveFolders';
import { problemSentence, type ProblemPlace } from './driveProblemText';
import { QUIET_ACTION } from './driveUi';

const CONNECTIONS_HREF = '/app/settings/integrations';

/** Does the problem send the person to Settings, Connections? */
function wantsConnections(p: DriveProblem): boolean {
    return p.code === 'drive_not_connected' || p.code === 'drive_unreachable' || p.code === 'drive_integration_off' || p.code === 'drive_scope_denied';
}

interface Props {
    error: unknown;
    provider: DriveProvider;
    /** When the error happened (ms), for the throttled time. */
    at: number;
    onRetry?: () => void;
    /** Where it happened (the top of a connected folder reads a missing folder as moved or removed). */
    place?: ProblemPlace;
}

export default function DriveProblemNote({ error, provider, at, onRetry, place }: Props) {
    const { t, locale } = useTranslation();
    const problem = driveProblemOf(error);
    return (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2.5 text-[13px] leading-snug text-[var(--text-primary)]" data-problem={problem.code ?? 'error'}>
            <AlertCircle size={16} className="mt-px shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <p className="m-0 [overflow-wrap:anywhere]">{problemSentence(t, problem, provider, { locale, at, place })}</p>
                <div className="mt-1.5 flex flex-wrap gap-2 empty:hidden">
                    {wantsConnections(problem) && <a href={CONNECTIONS_HREF} className={QUIET_ACTION}>{t('documents_drives.problem.go_connections')}</a>}
                    {onRetry && <button type="button" className={QUIET_ACTION} onClick={onRetry}>{t('documents_drives.retry')}</button>}
                </div>
            </div>
        </div>
    );
}
