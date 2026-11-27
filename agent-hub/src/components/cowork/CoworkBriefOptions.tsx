/**
 * What a member can choose while describing an assignment, before it exists: an Automations step to build on and
 * the AI model. On the orb landing (./CoworkHomeComposer.tsx) and on "Set it up yourself"
 * (./assignments/NewAssignment.tsx); the advanced brief form has the same two controls inside its own details.
 */
import CoworkModelPicker from './CoworkModelPicker';
import CoworkStepPicker from './CoworkStepPicker';
import type { ModelTierMap } from '@/api/queries/modelTiers';
import type { TranslateFn } from '@/hooks/useTranslation';

export interface CoworkBriefOptionsProps {
    stepTypes?: string[];
    /** The step's label was picked: the caller puts "Use the {step} step." into the sentence. */
    onPickStep: (label: string) => void;
    tiers: ModelTierMap;
    tier: string;
    onTier: (tier: string) => void;
    t: TranslateFn;
}

export default function CoworkBriefOptions({ stepTypes, onPickStep, tiers, tier, onTier, t }: CoworkBriefOptionsProps) {
    return (
        <div className="flex flex-wrap items-start justify-center gap-x-5 gap-y-1" data-testid="cowork-brief-options">
            <CoworkStepPicker types={stepTypes} onPick={onPickStep} t={t} className="py-1" summary={t('cowork_home.use_automation_step', 'Use an automation step')} />
            {Object.keys(tiers).length > 0 && <CoworkModelPicker tiers={tiers} value={tier} onChange={onTier} t={t} />}
        </div>
    );
}

/** The sentence with "Use the {step} step." on a line of its own. */
export function withStep(sentence: string, label: string, t: TranslateFn): string {
    return [sentence.trimEnd(), t('cowork_home.use_step', 'Use the {step} step.', { step: label })].filter(Boolean).join('\n');
}
