import { Stethoscope } from 'lucide-react';
import { Button } from '@/ui/Button';
import { useTranslation } from '@/hooks/useTranslation';
import { isDiagnosticsRateLimited, useRunMyTeamsDiagnostics } from '@/api/queries/teamsSetup';
import DiagnosticsChecklist from './DiagnosticsChecklist';

/**
 * "Test my connection": runs the Teams checklist for the signed-in person's own Microsoft
 * connection (POST /api/teams-setup/me/diagnostics) and shows the result. Read-only on
 * Microsoft's side; the server limits how often it may run, which reads as a short wait.
 */
export default function TeamsConnectionTest() {
    const { t } = useTranslation();
    const run = useRunMyTeamsDiagnostics();
    const report = run.data;
    const busy = run.isPending;
    let error: string | null = null;
    if (run.isError) error = isDiagnosticsRateLimited(run.error) ? t('teams_setup.ui.rate_limited') : t('teams_setup.ui.test_failed');

    return (
        <div className="flex flex-col gap-3" data-testid="teams-connection-test">
            <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.ui.test_intro')}</p>
            <div className="flex items-center gap-3">
                <Button variant="secondary" icon={Stethoscope} busy={busy} onClick={() => run.mutate()}>
                    {busy ? t('teams_setup.ui.testing') : report ? t('teams_setup.ui.test_again') : t('teams_setup.ui.test_my_connection')}
                </Button>
                {error && <span role="alert" className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] font-medium text-[var(--ui-danger)]">{error}</span>}
            </div>
            {report && <DiagnosticsChecklist checks={report.checks} overall={report.overall} ranAt={report.ranAt} />}
        </div>
    );
}
