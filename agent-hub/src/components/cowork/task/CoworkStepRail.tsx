import { useId, type KeyboardEvent } from 'react';
import { Check, CircleCheck } from 'lucide-react';
import type { PlanTryStep } from '@/api/coworkPlan.types';
import { mailSummary, traceLabel, traceState } from './traceModel';
import { StepTile } from './CoworkTaskFlow';
import { stepWord, type TaskStep } from './coworkTaskModel';
import type { TranslateFn } from '@/hooks/useTranslation';

interface Props {
    steps: TaskStep[]; selected?: string[];
    /** Say which steps the next message to Bee is about. Absent where that cannot be said. */
    onSelect?: (ids: string[]) => void;
    /** The step that is done now; the one the last run or test stopped at. */
    active?: string; stopped?: string; issue?: string;
    progress?: PlanTryStep[];
    disabled?: boolean;
    /** Say what choosing a step does; not while something is on the go. */
    hint?: boolean;
    t: TranslateFn;
}

function detailOf(step: TaskStep, { active, stopped, issue, t }: Pick<Props, 'active' | 'stopped' | 'issue' | 't'>): string {
    if (step.id === active) return t('cowork_task.orb.active', 'In progress');
    if (step.id === stopped) return issue ?? t('cowork_task.rail.stopped', 'It stopped here');
    return step.description || [stepWord(step, t), step.app].filter(Boolean).join(' · ');
}

function ProgressDetail({ record, t }: { record: PlanTryStep; t: TranslateFn }) {
    const state = traceState(record);
    return <small data-state={state}>
        {state === 'done' && <CircleCheck size={14} aria-hidden="true" />}
        {traceLabel(state, t)}{record.mail && ` · ${mailSummary(record.mail, t)}`}
    </small>;
}

export default function CoworkStepRail({ steps, selected = [], onSelect, active, stopped, issue, progress, disabled, hint = true, t }: Props) {
    const hintId = useId();
    const explained = hint && !!onSelect;
    const records = new Map(progress?.map(s => [s.id, s]));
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
                <span className="min-w-0"><strong>{step.title}</strong>
                    {records.has(step.id) ? <ProgressDetail record={records.get(step.id)!} t={t} /> : <small>{detailOf(step, { active, stopped, issue, t })}</small>}
                </span>
                {selected.includes(step.id) && <Check size={16} aria-hidden="true" className="cowork-rail-check" />}
            </button>
        </li>)}</ol>
    </aside>;
}
