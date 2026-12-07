/**
 * What Bee said about the steps it made, in one line beside them while they wait for a yes (./CoworkTaskNow.tsx, and
 * the test step of a new assignment, ../assignments/AssignmentTestStep.tsx): what they do each run, and what of the
 * instructions they leave out, such as an app that is not connected. So the owner reads that before approving.
 */
import type { PlanState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { plannerWordsOf } from '../coworkPlanModel';
import { META } from './taskUi';

export default function CoworkPlannerWords({ plan, className = META, t }: { plan: PlanState | null | undefined; className?: string; t: TranslateFn }) {
    const words = plannerWordsOf(plan);
    if (!words) return null;
    return (
        <p className={`m-0 break-words ${className}`} data-testid="cowork-planner-words">
            <span className="font-medium">{t('cowork_task.planner_words', 'What Bee said about these steps')}:</span> {words}
        </p>
    );
}
