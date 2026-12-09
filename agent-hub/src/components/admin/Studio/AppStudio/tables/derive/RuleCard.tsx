import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import { useState } from 'react';

import useTranslation from '@/hooks/useTranslation';
import type { DeriveTryResult } from '@/api/studioDerive';

import RuleInputs, { INPUT, LABEL } from './RuleInputs';
import { fillPercent, MULTI_TARGET_KINDS, ruleProblems, ruleTargets, sourceFields, TARGET_TYPES, targetFields } from './deriveModel';
import { ruleLine } from './wizardModel';
import type { DeriveRule } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const ICON_BTN = 'rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] disabled:opacity-40';
const NEW_FIELD = '__new__';

/** Creates a field on the table and answers its key (null when it could not). */
type CreateField = (spec: { name: string; type: string }) => string | null;

function NewFieldInputs({ onCreate, onCancel, disabled }: { onCreate: CreateField; onCancel: () => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const [type, setType] = useState<string>('text');
    return (
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_auto] items-end gap-2">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.new_field_name', 'New field')}</span>
                <input className={INPUT} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.new_field_type', 'Type')}</span>
                <select className={INPUT} value={type} disabled={disabled} onChange={(e) => setType(e.target.value)}>
                    {TARGET_TYPES.map((ty) => <option key={ty} value={ty}>{t(`studio_apps_tables.designer.type_${ty}`, ty)}</option>)}
                </select>
            </label>
            <button type="button" className="rounded-md border px-2 py-1.5 text-xs border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50"
                disabled={disabled || !name.trim()} onClick={() => { if (onCreate({ name, type })) onCancel(); }}>
                {t('studio_derive.add_field', 'Add field')}
            </button>
            <button type="button" className="px-1 py-1.5 text-xs text-[var(--text-tertiary)]" onClick={onCancel}>{t('common.cancel', 'Cancel')}</button>
        </div>
    );
}

interface PickerProps {
    rule: DeriveRule;
    table: ModelTable;
    onChange: (rule: DeriveRule) => void;
    onCreateField?: CreateField;
    disabled?: boolean;
}

/** Which field the rule fills (several for code), with a new field made on the spot. */
function TargetPicker({ rule, table, onChange, onCreateField, disabled }: PickerProps) {
    const { t } = useTranslation();
    const [adding, setAdding] = useState(false);
    const fields = targetFields(table).filter((f) => f.key !== rule.from);
    const create: CreateField = (spec) => {
        const key = onCreateField?.(spec) ?? null;
        if (key) onChange(MULTI_TARGET_KINDS.includes(rule.kind) ? { ...rule, targets: [...ruleTargets(rule), key] } : { ...rule, target: key });
        return key;
    };
    if (adding && onCreateField) return <NewFieldInputs onCreate={create} onCancel={() => setAdding(false)} disabled={disabled} />;
    if (MULTI_TARGET_KINDS.includes(rule.kind)) {
        const on = new Set(ruleTargets(rule));
        const toggle = (key: string) => onChange({ ...rule, targets: on.has(key) ? [...on].filter((k) => k !== key) : [...on, key] });
        return (
            <fieldset className="flex flex-col gap-1">
                <legend className={LABEL}>{t('studio_derive.fills_many', 'Fields it fills')}</legend>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-primary)]">
                    {fields.map((f) => (
                        <label key={f.key} className="inline-flex items-center gap-1">
                            <input type="checkbox" checked={on.has(f.key as string)} disabled={disabled} onChange={() => toggle(f.key as string)} />
                            {f.name || f.key}
                        </label>
                    ))}
                    {onCreateField ? <button type="button" className="text-[var(--text-secondary)] underline" onClick={() => setAdding(true)}>{t('studio_derive.new_field_option', 'New field…')}</button> : null}
                </div>
            </fieldset>
        );
    }
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_derive.fills', 'Fills')}</span>
            <select className={INPUT} value={rule.target || ''} disabled={disabled} aria-label={t('studio_derive.fills', 'Fills')}
                onChange={(e) => (e.target.value === NEW_FIELD ? setAdding(true) : onChange({ ...rule, target: e.target.value }))}>
                <option value="">{t('studio_derive.choose_field', 'Choose a field…')}</option>
                {fields.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                {onCreateField ? <option value={NEW_FIELD}>{t('studio_derive.new_field_option', 'New field…')}</option> : null}
            </select>
        </label>
    );
}

function SourcePicker({ rule, table, onChange, disabled }: PickerProps) {
    const { t } = useTranslation();
    if (rule.kind === 'link') return null;
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_derive.reads', 'Reads')}</span>
            <select className={INPUT} value={rule.from || ''} disabled={disabled} aria-label={t('studio_derive.reads', 'Reads')}
                onChange={(e) => onChange({ ...rule, from: e.target.value || undefined })}>
                <option value="">{rule.kind === 'expr' || rule.kind === 'code' ? t('studio_derive.whole_row', 'The whole row') : t('studio_derive.choose_field', 'Choose a field…')}</option>
                {sourceFields(table).map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
            </select>
        </label>
    );
}

/** The sample values next to what the rule made of them, and how often it filled the field. */
function RulePreview({ rule, preview, loading, failed }: { rule: DeriveRule; preview?: DeriveTryResult | null; loading?: boolean; failed?: boolean }) {
    const { t } = useTranslation();
    const targets = ruleTargets(rule);
    if (failed) return <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.preview_failed', 'No preview: the rule could not be tried on the samples.')}</p>;
    if (!preview) return loading ? <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.preview_loading', 'Trying it on the samples…')}</p> : null;
    const errors = preview.rows.filter((r) => r.errors?.length).length;
    return (
        <div className="flex flex-col gap-1" data-testid="rule-preview">
            <p className="text-[11px] text-[var(--text-secondary)]">
                {targets.map((k) => t('studio_derive.fill_share', '{field}: filled for {share} of the samples', { field: k, share: fillPercent(preview.fill?.[k]) })).join(' · ')}
                {errors ? ` · ${t('studio_derive.preview_errors', '{n} failed', { n: errors })}` : ''}
            </p>
            <div className="max-h-48 overflow-y-auto rounded-md border border-[var(--border-default)]">
                <table className="w-full text-[11px]">
                    <tbody>
                        {preview.rows.map((r, i) => (
                            // Sample rows have no id; their order is fixed for this answer.
                            <tr key={i} className="border-b last:border-b-0 border-[var(--border-default)]">
                                <td className="max-w-0 truncate px-2 py-0.5 text-[var(--text-tertiary)]">{rule.from ? String(r.input?.[rule.from] ?? '') : ''}</td>
                                <td className="px-2 py-0.5 text-[var(--text-primary)]">{targets.map((k) => formatValue(r.output?.[k])).join(' · ')}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function formatValue(v: unknown): string {
    if (v === null || v === undefined || v === '') return '–';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

interface RuleCardProps extends PickerProps {
    onRemove: () => void;
    onMove?: (delta: number) => void;
    first?: boolean;
    last?: boolean;
    defaultOpen?: boolean;
    preview?: { result?: DeriveTryResult | null; loading?: boolean; failed?: boolean } | null;
}

/** One rule: its one-line summary, and when opened its inputs, what it still needs and its preview. */
export default function RuleCard({ rule, table, onChange, onCreateField, onRemove, onMove, first, last, defaultOpen = false, preview = null, disabled }: RuleCardProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(defaultOpen);
    const problems = ruleProblems(rule, table.fields || [], t);
    const picker = { rule, table, onChange, onCreateField, disabled };
    return (
        <div className="rounded-md border border-[var(--border-default)]" data-testid="rule-card">
            <div className="flex items-center gap-1 px-2 py-1.5">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-[var(--text-primary)]" aria-expanded={open} onClick={() => setOpen(!open)}>
                    {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    <span className="truncate">{ruleLine(rule, table, t)}</span>
                    {problems.length ? <span className="shrink-0 text-[var(--warning)]">· {t('studio_derive.incomplete', 'incomplete')}</span> : null}
                </button>
                {onMove ? (
                    <>
                        <button type="button" className={ICON_BTN} disabled={disabled || first} aria-label={t('studio_derive.move_up', 'Move up')} onClick={() => onMove(-1)}><ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /></button>
                        <button type="button" className={ICON_BTN} disabled={disabled || last} aria-label={t('studio_derive.move_down', 'Move down')} onClick={() => onMove(1)}><ArrowDown className="h-3.5 w-3.5" aria-hidden="true" /></button>
                    </>
                ) : null}
                <button type="button" className={ICON_BTN} disabled={disabled} aria-label={t('studio_derive.remove_rule', 'Remove this rule')} onClick={onRemove}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>
            </div>
            {open ? (
                <div className="flex flex-col gap-2 border-t px-2 py-2 border-[var(--border-default)]">
                    {rule.kind === 'link' ? null : (
                        <div className="grid grid-cols-2 gap-2">
                            <SourcePicker {...picker} />
                            <TargetPicker {...picker} />
                        </div>
                    )}
                    <RuleInputs rule={rule} onChange={onChange} disabled={disabled} />
                    {problems.length ? <ul className="list-disc pl-4 text-[11px] text-[var(--text-secondary)]">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
                    {preview ? <RulePreview rule={rule} preview={preview.result} loading={preview.loading} failed={preview.failed} /> : null}
                </div>
            ) : null}
        </div>
    );
}
