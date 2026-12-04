import { useTranslation } from '@/hooks/useTranslation';
import DiagnosticsChecklist from '@/components/meetings/teamsSetup/DiagnosticsChecklist';
import type { TeamsDiagnosticsReport } from '@/components/meetings/teamsSetup/types';
import { SECTION_HEADING, SECTION_HINT } from './SsoFormParts';

/**
 * The checklist the Microsoft app registration test answers with (POST
 * /auth/providers/microsoft/test, `report`): whether the details are filled in, whether
 * Microsoft issues a token with the stored client ID and secret, and the redirect URIs to
 * check by hand. Nothing when the answer carried no report.
 */
export default function MicrosoftAppTestResult({ report }: { report?: TeamsDiagnosticsReport | null }) {
    const { t } = useTranslation();
    if (!report || !Array.isArray(report.checks)) return null;
    return (
        <section className="flex flex-col gap-2" aria-labelledby="ms-app-test-title" data-testid="ms-app-test-result">
            <div>
                <h3 id="ms-app-test-title" className={SECTION_HEADING}>{t('teams_setup.ui.app_test_title')}</h3>
                <p className={SECTION_HINT}>{t('teams_setup.ui.app_test_intro')}</p>
            </div>
            <DiagnosticsChecklist checks={report.checks} overall={report.overall} ranAt={report.ranAt} />
        </section>
    );
}
