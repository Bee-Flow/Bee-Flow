/**
 * What a member can choose while describing an assignment, before it exists: an Automations step to build on and
 * the AI model. On the orb landing (./CoworkHomeComposer.tsx) and on "Set it up yourself"
 * (./assignments/NewAssignment.tsx); the advanced brief form has the same two controls inside its own details.
 */
import { useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import CoworkModelPicker from './CoworkModelPicker';
import CoworkStepPicker from './CoworkStepPicker';
import QuietLink from './assignments/QuietLink';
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

/** "Options": a quiet link under Bee's input that opens a small popover with the AI model and the automation step. */
export default function CoworkBriefOptions({ stepTypes, onPickStep, tiers, tier, onTier, t }: CoworkBriefOptionsProps) {
    const [open, setOpen] = useState(false);
    const anchor = useRef<HTMLButtonElement | null>(null);
    if (!stepTypes?.length && Object.keys(tiers).length === 0) return null;
    return (
        <>
            <QuietLink ref={anchor} className="inline-flex items-center gap-1.5" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((was) => !was)} data-testid="cowork-brief-options">
                <SlidersHorizontal aria-hidden="true" size={14} />
                {t('cowork_clarity.options', 'Options')}
            </QuietLink>
            <AnchoredMenu open={open} onClose={() => setOpen(false)} anchorRef={anchor} align="left" minWidth={260} role="dialog" aria-label={t('cowork_clarity.options', 'Options')}
                className="flex flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 shadow-[var(--ui-shadow-float)]">
                <CoworkStepPicker types={stepTypes} onPick={(label) => { setOpen(false); onPickStep(label); }} t={t} className="py-1" summary={t('cowork_home.use_automation_step', 'Use an automation step')} />
                {Object.keys(tiers).length > 0 && <CoworkModelPicker tiers={tiers} value={tier} onChange={onTier} t={t} />}
            </AnchoredMenu>
        </>
    );
}

/** The sentence with "Use the {step} step." on a line of its own. */
export function withStep(sentence: string, label: string, t: TranslateFn): string {
    return [sentence.trimEnd(), t('cowork_home.use_step', 'Use the {step} step.', { step: label })].filter(Boolean).join('\n');
}
