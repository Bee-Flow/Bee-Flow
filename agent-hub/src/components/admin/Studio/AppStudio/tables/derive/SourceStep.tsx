import { Loader2 } from 'lucide-react';

import useTranslation from '@/hooks/useTranslation';

import { INPUT, LABEL } from './RuleInputs';
import { splittableFields } from './wizardModel';
import type { SampleValue } from './wizardModel';
import type { ProposeMethod } from './useSplitWizard';
import type { ModelTable } from '../tablesManagerModel';

const CHIP = 'rounded-full border px-2.5 py-0.5 text-xs border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]';
/** Goals a person can pick with one click (their words go into the goal as typed text). */
const CHIPS: Array<[string, string]> = [
    ['studio_derive.chip_size', 'size'],
    ['studio_derive.chip_material', 'material'],
    ['studio_derive.chip_pieces', 'pieces per pack'],
    ['studio_derive.chip_colour', 'colour'],
    ['studio_derive.chip_kind', 'kind of product'],
];

export interface SourceStepProps {
    table: ModelTable;
    from: string;
    onFrom: (key: string) => void;
    /** The most frequent values of the column, with how many rows hold each. */
    values: SampleValue[];
    loading: boolean;
    /** No stored or file values to show: the person types a few examples (null: not offered). */
    typed: string;
    onTyped: ((text: string) => void) | null;
    goal: string;
    onGoal: (goal: string) => void;
    /** Fixed rules found in the values (no AI), a proposal from the AI, or a split formula. */
    method: ProposeMethod;
    onMethod: (method: ProposeMethod) => void;
}

function ValueList({ values }: { values: SampleValue[] }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_derive.values_counted', 'The most frequent values ({n})', { n: values.length })}</span>
            <ul className="max-h-72 overflow-y-auto rounded-md border text-xs border-[var(--border-default)]" data-testid="sample-values">
                {values.map((v) => (
                    <li key={v.value} className="flex items-baseline gap-2 border-b px-2 py-1 last:border-b-0 border-[var(--border-default)]">
                        <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">{v.value}</span>
                        <span className="shrink-0 tabular-nums text-[var(--text-tertiary)]" aria-label={t('studio_derive.value_rows', '{n} rows', { n: v.count })}>{v.count.toLocaleString()}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function GoalInput({ goal, onGoal }: { goal: string; onGoal: (goal: string) => void }) {
    const { t } = useTranslation();
    const add = (word: string) => {
        const parts = goal.split(',').map((p) => p.trim()).filter(Boolean);
        if (!parts.includes(word)) onGoal([...parts, word].join(', '));
    };
    return (
        <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.goal_ask', 'What do you want to get out of it? (optional)')}</span>
                <input className={INPUT} value={goal} onChange={(e) => onGoal(e.target.value)} placeholder={t('studio_derive.goal_example', 'for example: size, material, pieces per pack')} />
            </label>
            <div className="flex flex-wrap gap-1.5">
                {CHIPS.map(([key, en]) => {
                    const word = t(key, en);
                    return <button key={key} type="button" className={CHIP} onClick={() => add(word)}>{word}</button>;
                })}
            </div>
        </div>
    );
}

function MethodChoice({ method, onMethod }: { method: ProposeMethod; onMethod: (method: ProposeMethod) => void }) {
    const { t } = useTranslation();
    const options: Array<[ProposeMethod, string, string, string, string]> = [
        ['static', 'studio_derive.method_static', 'Fixed rules (no AI)', 'studio_derive.method_static_hint', 'Maker, type code, units such as A, V, W and mm, and the words that recur. The same result every time.'],
        ['ai', 'studio_derive.method_ai', 'AI proposal', 'studio_derive.method_ai_hint', 'The AI reads the values and proposes fields. You can say what you want to get out of it.'],
        ['formula', 'studio_derive.method_formula', 'Formula', 'studio_derive.method_formula_hint', 'One formula takes the text apart into several fields, shown on the values as you type. The AI can write it for you.'],
    ];
    return (
        <fieldset className="flex flex-col gap-1.5">
            <legend className={LABEL}>{t('studio_derive.method_ask', 'How to find the fields')}</legend>
            {options.map(([value, key, en, hintKey, hintEn]) => (
                <label key={value} aria-label={t(key, en)} className="flex cursor-pointer items-start gap-2 text-sm text-[var(--text-primary)]">
                    <input type="radio" name="split-method" className="mt-1" checked={method === value} onChange={() => onMethod(value)} />
                    <span className="flex flex-col">
                        <span>{t(key, en)}</span>
                        <span className="text-xs text-[var(--text-tertiary)]">{t(hintKey, hintEn)}</span>
                    </span>
                </label>
            ))}
        </fieldset>
    );
}

/** Step 1: which column, its values with how often each occurs, and what to get out of it. */
export default function SourceStep({ table, from, onFrom, values, loading, typed, onTyped, goal, onGoal, method, onMethod }: SourceStepProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.source_field', 'The column to split')}</span>
                <select className={INPUT} value={from} onChange={(e) => onFrom(e.target.value)} aria-label={t('studio_derive.source_field', 'The column to split')}>
                    <option value="">{t('studio_derive.choose_field', 'Choose a field…')}</option>
                    {splittableFields(table).map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </select>
            </label>
            {from && loading ? (
                <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-tertiary)]"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t('studio_derive.loading_samples', 'Reading values…')}</p>
            ) : null}
            {from && values.length && !onTyped ? <ValueList values={values} /> : null}
            {from && !loading && onTyped ? (
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.typed_samples', 'No stored values yet. Type a few examples, one per line')}</span>
                    <textarea className={`${INPUT} font-mono text-xs`} rows={5} value={typed} onChange={(e) => onTyped(e.target.value)} />
                </label>
            ) : null}
            {from ? <MethodChoice method={method} onMethod={onMethod} /> : null}
            {from && method !== 'static' ? <GoalInput goal={goal} onGoal={onGoal} /> : null}
        </div>
    );
}
