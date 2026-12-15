/**
 * The journey of a screen test as a list of steps, one row each in the style of the logic table of
 * the editor: what the step does, on which part of the screen, with which value. A person picks the
 * part of the screen from the list of the screen (its label and type), never types an id.
 */
import { Plus, Trash2 } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Select, TextField } from '@/ui/fields';
import { componentTypeLabel } from '../editor/componentTypeText';
import type { JourneyStep, ScreenNodeInfo, StepKind } from './screenSpec';

const STEP_WORDS: Array<[StepKind, string, string]> = [
    ['click', 'studio_tests.step_click', 'Click'],
    ['fill', 'studio_tests.step_fill', 'Type into'],
    ['pickFiles', 'studio_files.test_pick', 'Choose test files'],
    ['download', 'studio_files.test_download', 'Check ZIP download'],
    ['waitNode', 'studio_tests.step_wait_node', 'Wait for'],
    ['waitText', 'studio_tests.step_wait_text', 'Wait for the text'],
];

/** A part of the screen as a person knows it: its label, and its kind in words (the same kind twice is told apart by its number). */
function nodeLabels(nodes: ScreenNodeInfo[], t: TranslateFn): Map<string, string> {
    const out = new Map<string, string>();
    const seen = new Map<string, number>();
    for (const n of nodes) {
        const kind = componentTypeLabel(n.type, t);
        const base = n.label ? `${n.label} (${kind})` : kind;
        const nth = (seen.get(base) ?? 0) + 1;
        seen.set(base, nth);
        out.set(n.id, nth > 1 ? `${base} ${nth}` : base);
    }
    return out;
}

interface Props {
    steps: JourneyStep[];
    nodes?: ScreenNodeInfo[];
    disabled?: boolean;
    onChange: (steps: JourneyStep[]) => void;
}

interface TargetProps {
    step: JourneyStep;
    nodes?: ScreenNodeInfo[];
    labels: Map<string, string>;
    disabled?: boolean;
    patch: (p: Partial<JourneyStep>) => void;
}

function Target({ step, nodes, labels, disabled, patch }: TargetProps) {
    const { t } = useTranslation();
    if (step.kind === 'waitText') {
        return <TextField aria-label={t('studio_tests.step_text', 'Text')} value={step.value} maxLength={200} disabled={disabled} onChange={e => patch({ value: e.target.value })} />;
    }
    if (!nodes) {
        const name = t('studio_tests.component_control', 'Button or field label');
        return <TextField aria-label={name} placeholder={name} maxLength={160} value={step.node} disabled={disabled} onChange={e => patch({ node: e.target.value })} />;
    }
    return (
        <Select wrapperClassName="w-full" aria-label={t('studio_tests.step_node', 'Part of the screen')} value={step.node} disabled={disabled} onChange={e => patch({ node: e.target.value })}>
            <option value="">-</option>
            {nodes.map(n => <option key={n.id} value={n.id}>{labels.get(n.id)}</option>)}
            {step.node && !labels.has(step.node) ? <option value={step.node}>{t('studio_tests.step_node_gone', 'A part that is no longer on the screen')}</option> : null}
        </Select>
    );
}

/** Screen tests have a node catalogue. In an isolated component the AI or the owner names visible controls. */
export default function JourneyEditor({ steps, nodes, disabled, onChange }: Props) {
    const { t } = useTranslation();
    const labels = nodeLabels(nodes ?? [], t);
    const set = (i: number, patch: Partial<JourneyStep>) => onChange(steps.map((s, k) => (k === i ? { ...s, ...patch } : s)));
    const add = () => onChange([...steps, { kind: 'click', node: nodes?.[0]?.id ?? '', value: '' }]);
    const full = nodes ? !nodes.length || steps.length >= 50 : steps.length >= 8;
    return (
        <div className="@container flex flex-col gap-2" data-testid="journey-editor">
            <p className="text-xs font-medium text-[var(--ui-text-muted)]">{t('studio_tests.journey_title', 'Steps')}</p>
            {!nodes && <p className="text-xs text-[var(--ui-text-subtle)]">{t('studio_tests.component_journey', 'Use the exact button label, field label or placeholder. Each label must identify one control. You can add up to eight steps.')}</p>}
            {steps.length ? (
                <ol className="divide-y divide-[var(--border-default)] text-xs">
                    {steps.map((s, i) => (
                        <li key={i} className="flex items-start gap-2 py-2 text-[var(--text-primary)]" data-journey-step={i}>
                            <span className="w-4 py-2 text-[var(--text-tertiary)]">{i + 1}</span>
                            <div className="flex min-w-0 flex-1 flex-col gap-2 @min-[520px]:flex-row">
                                <Select
                                    wrapperClassName="min-w-[9.5rem]" aria-label={t('studio_tests.step_kind', 'What the step does')} value={s.kind} disabled={disabled}
                                    onChange={(e) => set(i, { kind: e.target.value as StepKind, value: '' })}
                                >
                                    {STEP_WORDS.filter(([kind]) => nodes || (kind !== 'pickFiles' && kind !== 'download')).map(([kind, key, english]) => <option key={kind} value={kind}>{t(key, english)}</option>)}
                                </Select>
                                <div className="min-w-0 flex-1">
                                    <Target step={s} nodes={nodes} labels={labels} disabled={disabled} patch={p => set(i, p)} />
                                </div>
                                {(s.kind === 'pickFiles' || s.kind === 'download') && <div className="min-w-0 flex-1">
                                    <TextField aria-label={t('studio_files.test_names', 'Test file names')} maxLength={2000}
                                        placeholder={s.kind === 'pickFiles' ? 'one.txt, two.csv' : 'documents.zip'}
                                        value={s.value} disabled={disabled} onChange={(e) => set(i, { value: e.target.value })} />
                                </div>}
                                {s.kind === 'fill' && <div className="min-w-0 flex-1">
                                    <TextField aria-label={t('studio_tests.step_value', 'What is typed')} maxLength={500} value={s.value} disabled={disabled} onChange={(e) => set(i, { value: e.target.value })} />
                                </div>}
                            </div>
                            <IconButton icon={Trash2} label={t('studio_tests.step_remove', 'Remove this step')} size="sm" disabled={disabled} onClick={() => onChange(steps.filter((_, k) => k !== i))} />
                        </li>
                    ))}
                </ol>
            ) : <p className="text-xs text-[var(--ui-text-subtle)]">{t('studio_tests.journey_empty', 'No steps: the screen is only opened and read.')}</p>}
            <div><Button size="sm" icon={Plus} onClick={add} disabled={disabled || full}>{t('studio_tests.step_add', 'Add a step')}</Button></div>
        </div>
    );
}
