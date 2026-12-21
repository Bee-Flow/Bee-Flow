import { ArrowLeft } from 'lucide-react';
import type { StageKey } from '@/api/stagesApi';
import { useStageIdentityAccess } from '@/api/queries/stageReads';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import Button from '@/components/shared/Button';
import { useTranslation } from '@/hooks/useTranslation';
import type { SolutionProject } from './SolutionDetail.types';
import { useStageLabel } from './pipeline/StageSwitcher';
import IdentitySettings from './pipeline/settings/IdentitySettings';

type Props = { project: SolutionProject; stage: StageKey; onBack: () => void };

/** No pipeline, project resources or other stage settings are loaded by this view. */
export default function StageIdentityAccess({ project, stage, onBack }: Props) {
    const { t } = useTranslation();
    const label = useStageLabel();
    const license = useLicenseContext();
    const checking = !!(license.loading || license.entLoading);
    const allowed = !checking && license.hasFeature('blueprint_packaging');
    const access = useStageIdentityAccess(project.id, stage, allowed);
    const fallback = project.name && project.name !== '…' ? project.name : project.id;
    const name = access.isSuccess ? access.data.name || fallback : fallback;
    return (
        <main className="h-full overflow-y-auto p-5 text-sm text-[var(--text-primary)]">
            <div className="mx-auto max-w-2xl space-y-4">
                <Button size="sm" variant="secondary" onClick={onBack}>
                    <ArrowLeft size={16} aria-hidden />{t('solutions.back', 'All Solutions')}
                </Button>
                <h1 className="text-xl font-semibold break-words">{name} · {label(stage)}</h1>
                {checking || (allowed && access.isPending) ? (
                    <p role="status">{t('stage_settings.loading', 'Loading...')}</p>
                ) : !allowed ? (
                    <p role="alert">{t('automation_handover.not_licensed', 'Managing a stage identity requires Solution packaging.')}</p>
                ) : access.isSuccess ? (
                    <section className="rounded-xl border border-[var(--border-default)] p-4">
                        <p>{t('automation_handover.stage_only', 'You can manage this stage’s execution identity here. Project access is managed separately.')}</p>
                        <IdentitySettings key={access.data.projectId} id={project.id} stage={stage}
                            onChanged={() => void access.refetch()} />
                    </section>
                ) : (
                    <div className="space-y-2">
                        <p role="alert">{t('automation_handover.stage_failed', 'Could not open this stage. Check the link and your organisation permissions.')}</p>
                        <Button size="sm" variant="secondary" onClick={() => void access.refetch()}>
                            {t('automation_handover.retry', 'Try again')}
                        </Button>
                    </div>
                )}
            </div>
        </main>
    );
}
