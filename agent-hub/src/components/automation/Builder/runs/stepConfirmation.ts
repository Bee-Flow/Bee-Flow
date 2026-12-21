import type useConfirm from '@/components/shared/useConfirm';
import type { ExecuteStepResult, SideEffectStep } from '@/hooks/automationBuilder/useRunControls';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { FlowDefinition, FlowStep } from '../flow/types';

type Confirm = ReturnType<typeof useConfirm>['confirm'];

/** The steps a 409 side_effects_need_confirm names, by the labels on the canvas. */
function sideEffectNames(def: FlowDefinition | null | undefined, steps: SideEffectStep[]): string {
    const graph = [def?.trigger, ...(def?.triggers || []), ...(def?.steps || [])].filter(Boolean) as FlowStep[];
    return steps.map((s) => {
        const onCanvas = graph.find(g => g.id === s.stepId);
        return String(onCanvas?.label || s.label || s.tool || s.stepId);
    }).join(', ');
}

type Confirmation = Extract<ExecuteStepResult, { kind: 'needs_confirm' }>;

function confirmExecution(confirm: Confirm, t: TranslateFn, def: FlowDefinition | null, plan: Confirmation) {
    const live = t('automation_edits.execute_live', 'These steps may send messages or write data for real: {steps}.', { steps: sideEffectNames(def, plan.steps) });
    const simulated = plan.simulated.length
        ? t('automation_edits.simulated', 'Simulated steps include {steps}.', { steps: sideEffectNames(def, plan.simulated.map(stepId => ({ stepId }))) })
        : '';
    return confirm({
        title: t('automation_edits.execute_title', 'Run these actions for real?'),
        description: [live, simulated].filter(Boolean).join(' '),
        confirmLabel: t('automation_testing.execute_confirm.confirm', 'Run them'),
        destructive: true,
    });
}

export async function executeReviewed(
    execute: (planToken?: string) => Promise<ExecuteStepResult>,
    def: FlowDefinition | null,
    confirm: Confirm,
    t: TranslateFn,
) {
    const first = await execute();
    if (first?.kind !== 'needs_confirm') return first;
    if (!first.planToken || !first.steps.length) {
        throw new Error(t('automation_edits.no_plan', 'The execution plan is unavailable. Nothing was started.'));
    }
    if (!await confirmExecution(confirm, t, def, first)) return first;
    const second = await execute(first.planToken);
    if (second?.kind === 'needs_confirm') {
        throw new Error(t('automation_edits.plan_changed', 'The execution plan changed. Review it again before running.'));
    }
    return second;
}
