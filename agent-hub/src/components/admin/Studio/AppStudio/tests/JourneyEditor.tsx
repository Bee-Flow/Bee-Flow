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
    nodes: ScreenNodeInfo[];
    disabled?: boolean;
    onChange: (steps: JourneyStep[]) => void;
}

export default function JourneyEditor({ steps, nodes, disabled, onChange }: Props) {
    const { t } = useTranslation();
    const labels = nodeLabels(nodes, t);
    const set = (i: number, patch: Partial<JourneyStep>) => onChange(steps.map((s, k) => (k === i ? { ...s, ...patch } : s)));
    const add = () => onChange([...steps, { kind: 'click', node: nodes[0]?.id ?? '', value: '' }]);
    return (
        <div className="flex flex-col gap-2" data-testid="journey-editor">
            <p className="text-xs font-medium text-[var(--ui-text-muted)]">{t('studio_tests.journey_title', 'Steps')}</p>
            {steps.length ? (
                <table className="w-full text-xs">
                    <tbody className="divide-y divide-[var(--border-default)]">
                        {steps.map((s, i) => (
                            <tr key={i} className="align-top text-[var(--text-primary)]" data-journey-step={i}>
                                <td className="w-6 py-2 pr-2 text-[var(--text-tertiary)]">{i + 1}</td>
                                <td className="py-2 pr-2">
                                    <Select
                                        wrapperClassName="min-w-[9.5rem]" aria-label={t('studio_tests.step_kind', 'What the step does')} value={s.kind} disabled={disabled}
                                        onChange={(e) => set(i, { kind: e.target.value as StepKind })}
                                    >
                                        {STEP_WORDS.map(([kind, key, english]) => <option key={kind} value={kind}>{t(key, english)}</option>)}
                                    </Select>
                                </td>
                                <td className="w-full py-2 pr-2">
                                    {s.kind === 'waitText' ? (
                                        <TextField aria-label={t('studio_tests.step_text', 'Text')} value={s.value} disabled={disabled} onChange={(e) => set(i, { value: e.target.value })} />
                                    ) : (
                                        <Select wrapperClassName="w-full" aria-label={t('studio_tests.step_node', 'Part of the screen')} value={s.node} disabled={disabled} onChange={(e) => set(i, { node: e.target.value })}>
                                            <option value="">-</option>
                                            {nodes.map((n) => <option key={n.id} value={n.id}>{labels.get(n.id)}</option>)}
                                            {s.node && !nodes.some((n) => n.id === s.node) ? <option value={s.node}>{t('studio_tests.step_node_gone', 'A part that is no longer on the screen')}</option> : null}
                                        </Select>
                                    )}
                                </td>
                                <td className="py-2 pr-2">
                                    {s.kind === 'fill' ? <TextField aria-label={t('studio_tests.step_value', 'What is typed')} value={s.value} disabled={disabled} onChange={(e) => set(i, { value: e.target.value })} /> : null}
                                </td>
                                <td className="py-2">
                                    <IconButton icon={Trash2} label={t('studio_tests.step_remove', 'Remove this step')} size="sm" disabled={disabled} onClick={() => onChange(steps.filter((_, k) => k !== i))} />
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            ) : <p className="text-xs text-[var(--ui-text-subtle)]">{t('studio_tests.journey_empty', 'No steps: the screen is only opened and read.')}</p>}
            <div><Button size="sm" icon={Plus} onClick={add} disabled={disabled || !nodes.length}>{t('studio_tests.step_add', 'Add a step')}</Button></div>
        </div>
    );
}
