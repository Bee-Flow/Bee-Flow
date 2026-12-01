import { useId, type KeyboardEvent } from 'react';
import { StepTile } from './CoworkTaskFlow';
import { stepWord, type TaskStep } from './coworkTaskModel';
import type { TranslateFn } from '@/hooks/useTranslation';

interface Props {
    steps: TaskStep[]; selected?: string[];
    /** Say which steps the next message to Bee is about. Absent where that cannot be said. */
    onSelect?: (ids: string[]) => void;
    /** The step that is done now; the one the last run or test stopped at. */
    active?: string; stopped?: string;
    disabled?: boolean;
    /** Say what choosing a step does; not while something is on the go. */
    hint?: boolean;
    t: TranslateFn;
}

function detailOf(step: TaskStep, { active, stopped, t }: Pick<Props, 'active' | 'stopped' | 't'>): string {
    if (step.id === active) return t('cowork_task.orb.active', 'In progress');
    if (step.id === stopped) return t('cowork_task.rail.stopped', 'It stopped here');
    return step.description || [stepWord(step, t), step.app].filter(Boolean).join(' · ');
}

export default function CoworkStepRail({ steps, selected = [], onSelect, active, stopped, disabled, hint = true, t }: Props) {
    const hintId = useId();
    const explained = hint && !!onSelect;
    if (!steps.length) return null;
    const toggle = (id: string) => onSelect?.(selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id]);
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || selected.length === 0) return;
        e.stopPropagation();
        onSelect?.([]);
    };
    return <aside className="cowork-step-rail" aria-label={t('cowork_task.steps.heading', 'Steps')}>
        <h2>{t('cowork_task.steps.heading', 'Steps')}</h2>
        {explained && <p id={hintId} className="cowork-step-hint">{t('cowork_task.rail.hint', 'Choose steps to tell Bee what to change in them.')}</p>}
        <ol>{steps.map(step => <li key={step.id} aria-current={step.id === active ? 'step' : undefined} data-stopped={step.id === stopped ? '' : undefined}>
            <button type="button" aria-pressed={selected.includes(step.id)} aria-describedby={explained ? hintId : undefined} disabled={disabled || !onSelect}
                onKeyDown={onKeyDown} onClick={() => toggle(step.id)}>
                <StepTile step={step} />
                <span className="min-w-0"><strong>{step.title}</strong><small>{detailOf(step, { active, stopped, t })}</small></span>
            </button>
        </li>)}</ol>
    </aside>;
}
