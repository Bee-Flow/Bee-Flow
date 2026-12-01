import type { PlanDraft, PlanParameter } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';

/** "Get the mail · Folder": one setting of a step, in words. */
export function parameterLabel(p: PlanParameter, draft: PlanDraft | null | undefined, t: TranslateFn): string {
    const field = {
        query: t('cowork_task.param.query', 'Search filter'), folder: t('cowork_task.param.folder', 'Folder'),
        path: t('cowork_task.param.path', 'File path'), subject: t('cowork_task.param.subject', 'Subject'),
        to: t('cowork_task.param.to', 'Recipient'),
    }[p.field];
    const step = draft?.view.steps.find((s) => s.id === p.stepId)?.title;
    return [step, field].filter(Boolean).join(' · ');
}
