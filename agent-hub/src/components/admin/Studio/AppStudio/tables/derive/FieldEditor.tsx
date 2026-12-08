import { ArrowLeft, Loader2, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import useTranslation from '@/hooks/useTranslation';
import type { DeriveTryResult } from '@/api/studioDerive';

import RuleInputs, { INPUT, LABEL } from './RuleInputs';
import { ruleProblems } from './deriveModel';
import type { DeriveKind, DeriveRule } from './deriveModel';
import { fillText } from './fieldStats';
import type { FieldStats } from './fieldStats';
import { ADVANCED_KINDS, PLAIN_KINDS, kindChoice } from './wizardModel';
import type { FieldColumn, SampleValue } from './wizardModel';
import type { ModelTable } from '../tablesManagerModel';

/**
 * One field of the split wizard, opened from its column: its name and type, how it is found (in
 * plain words; a formula or a script behind "Advanced"), a fallback per extra rule, what it finds
 * in the sample values, and asking the model to find it.
 */

/** The types a field the wizard made may take. */
const FIELD_TYPES = ['text', 'number', 'bool', 'date', 'select', 'multiselect'];
const SMALL_BTN = 'inline-flex items-center gap-1.5 self-start rounded-md border px-2.5 py-1.5 text-xs border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50';

export interface FieldEditorProps {
    table: ModelTable;
    column: FieldColumn;
    /** The field was made in the wizard: its type can still change. */
    isNew: boolean;
    values: SampleValue[];
    from: string;
    preview: { result: DeriveTryResult | null; loading: boolean; failed: boolean; unavailable: boolean };
    stats?: FieldStats;
    onBack: () => void;
    onRename: (name: string) => void;
    onType: (type: string) => void;
    onKind: (ruleId: string, kind: DeriveKind) => void;
    onRule: (rule: DeriveRule) => void;
    onRemoveRule: (ruleId: string) => void;
    /** Another rule for the field, tried where the ones before it found nothing. */
    onAddRule: () => void;
    onRemoveField: () => void;
    /** Ask the model to find this field (null when the table is not on the server yet). */
    onAsk: ((goal: string) => void) | null;
    asking: boolean;
}

function KindPicker({ rule, onKind }: { rule: DeriveRule; onKind: (kind: DeriveKind) => void }) {
    const { t } = useTranslation();
    const [advanced, setAdvanced] = useState(ADVANCED_KINDS.includes(rule.kind));
    const option = (kind: DeriveKind) => (
        <label key={kind} className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <input type="radio" name={`kind-${rule.id}`} checked={rule.kind === kind} onChange={() => onKind(kind)} />
            {kindChoice(kind, t)}
        </label>
    );
    return (
        <fieldset className="flex flex-col gap-1">
            <legend className={LABEL}>{t('studio_derive.how_found', 'How it is found')}</legend>
            {PLAIN_KINDS.map(option)}
            <button type="button" className="self-start text-[11px] text-[var(--text-tertiary)] underline" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
                {t('studio_derive.advanced', 'Advanced')}
            </button>
            {advanced ? ADVANCED_KINDS.map(option) : null}
        </fieldset>
    );
}

function RuleBlock({ rule, index, table, onKind, onRule, onRemove }: { rule: DeriveRule; index: number; table: ModelTable; onKind: FieldEditorProps['onKind']; onRule: FieldEditorProps['onRule']; onRemove: (() => void) | null }) {
    const { t } = useTranslation();
    const problems = ruleProblems(rule, table.fields || [], t);
    return (
        <div className="flex flex-col gap-2 rounded-md border px-2 py-2 border-[var(--border-default)]" data-testid="field-rule">
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">{index ? t('studio_derive.fallback', 'If that finds nothing') : t('studio_derive.first_rule', 'First try')}</span>
                {onRemove ? <button type="button" className="text-[var(--text-tertiary)]" aria-label={t('studio_derive.remove_rule', 'Remove this rule')} onClick={onRemove}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button> : null}
            </div>
            <KindPicker rule={rule} onKind={(kind) => onKind(rule.id, kind)} />
            <RuleInputs rule={rule} onChange={onRule} />
            {problems.length ? <ul className="list-disc pl-4 text-[11px] text-[var(--text-secondary)]">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
        </div>
    );
}

function FieldPreview({ column, values, from, preview, stats }: Pick<FieldEditorProps, 'column' | 'values' | 'from' | 'preview' | 'stats'>) {
    const { t } = useTranslation();
    if (preview.unavailable) return <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.preview_after_save', 'The preview shows once this table is saved.')}</p>;
    if (preview.failed) return <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.preview_failed', 'No preview: the rule could not be tried on the samples.')}</p>;
    if (!preview.result) return preview.loading ? <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.preview_loading', 'Trying it on the samples…')}</p> : null;
    const out = new Map(preview.result.rows.map((r) => [String(r.input?.[from] ?? ''), r.output?.[column.key]]));
    return (
        <div className="flex flex-col gap-1" data-testid="field-preview">
            <span className="text-[11px] text-[var(--text-secondary)]">{fillText(stats, preview.result.fill?.[column.key], values.length, t)}</span>
            <div className="max-h-56 overflow-y-auto rounded-md border border-[var(--border-default)]">
                <table className="w-full text-[11px]">
                    <tbody>
                        {values.map((v) => {
                            const got = out.get(v.value);
                            return (
                                <tr key={v.value} className="border-b last:border-b-0 border-[var(--border-default)]">
                                    <td className="max-w-0 truncate px-2 py-0.5 text-[var(--text-tertiary)]">{v.value}</td>
                                    <td className="px-2 py-0.5 text-[var(--text-primary)]">{got === null || got === undefined || got === '' ? '–' : Array.isArray(got) ? got.join(', ') : String(got)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function AskModel({ onAsk, asking }: { onAsk: (goal: string) => void; asking: boolean }) {
    const { t } = useTranslation();
    const [goal, setGoal] = useState('');
    return (
        <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.ask_example', 'Describe it, with an example if you can')}</span>
                <input className={INPUT} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={t('studio_derive.ask_placeholder', 'the size in mm, as in "28 MM"')} />
            </label>
            <button type="button" className={SMALL_BTN} disabled={asking} onClick={() => onAsk(goal)}>
                {asking ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {t('studio_derive.ask_find', 'Find it for me')}
            </button>
        </div>
    );
}

export default function FieldEditor(props: FieldEditorProps) {
    const { t } = useTranslation();
    const { table, column, isNew, onBack, onRename, onType, onRemoveField, onAsk } = props;
    const field = (table.fields || []).find((f) => f.key === column.key);
    return (
        <div className="flex flex-col gap-3" data-testid="field-editor">
            <button type="button" className="inline-flex items-center gap-1 self-start text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]" onClick={onBack}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {t('studio_derive.all_fields', 'All fields')}
            </button>
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.field_name', 'Name')}</span>
                    <input className={INPUT} value={String(field?.name ?? column.name)} onChange={(e) => onRename(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.new_field_type', 'Type')}</span>
                    <select className={INPUT} value={column.type} disabled={!isNew} onChange={(e) => onType(e.target.value)}>
                        {(FIELD_TYPES.includes(column.type) ? FIELD_TYPES : [column.type, ...FIELD_TYPES]).map((ty) => <option key={ty} value={ty}>{t(`studio_apps_tables.designer.type_${ty}`, ty)}</option>)}
                    </select>
                </label>
            </div>
            {column.rules.map((rule, i) => (
                <RuleBlock key={rule.id} rule={rule} index={i} table={table} onKind={props.onKind} onRule={props.onRule}
                    onRemove={column.rules.length > 1 ? () => props.onRemoveRule(rule.id) : null} />
            ))}
            <button type="button" className={SMALL_BTN} onClick={props.onAddRule}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t('studio_derive.add_fallback', 'Add another way to find it')}
            </button>
            {onAsk ? <AskModel onAsk={onAsk} asking={props.asking} /> : null}
            <FieldPreview column={column} values={props.values} from={props.from} preview={props.preview} stats={props.stats} />
            <button type="button" className={`${SMALL_BTN} text-[var(--text-secondary)]`} onClick={onRemoveField}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {t('studio_derive.remove_field', 'Remove this field')}
            </button>
        </div>
    );
}
