import { Loader2, Sparkles } from 'lucide-react';

import useTranslation from '@/hooks/useTranslation';
import { SCAN_FUNCTION_DOCS } from '@shared/expr/scan.mjs';

import { INPUT, LABEL } from './RuleInputs';
import { FORMULA_TYPES } from './splitFormula';
import type { SplitFormula } from './useSplitFormula';
import type { Proposals } from './useSplitWizard';
import type { ModelTable } from '../tablesManagerModel';

/**
 * Step 2 of the split wizard with the "Formula" way: the formula, the fields it fills (the keys of
 * its object; a new one can be named and typed), what it gives on the sample values as it is
 * typed, and "Let the AI write it".
 */

const SMALL_BTN = 'inline-flex items-center gap-1.5 self-start rounded-md border px-2.5 py-1.5 text-xs border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50';

export interface FormulaStepProps {
    /** The table as it was before the wizard: its fields keep their name and type. */
    before: ModelTable | undefined;
    from: string;
    goal: string;
    split: SplitFormula;
    proposals: Proposals | null;
}

function cell(v: unknown): string {
    if (v === null || v === undefined || v === '') return '–';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function FieldList({ split, before }: { split: SplitFormula; before: ModelTable | undefined }) {
    const { t } = useTranslation();
    if (!split.keys.length) return null;
    const had = new Map((before?.fields || []).map((f) => [f.key, f]));
    return (
        <fieldset className="flex flex-col gap-1.5" data-testid="formula-fields">
            <legend className={LABEL}>{t('studio_derive.formula_fields', 'The fields it fills')}</legend>
            {split.keys.map((key) => {
                const old = had.get(key);
                if (old) return <p key={key} className="text-xs text-[var(--text-secondary)]">{t('studio_derive.formula_existing', '{name}: a field the table has', { name: old.name || key })}</p>;
                return (
                    <div key={key} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
                        <input className={INPUT} aria-label={t('studio_derive.formula_field_name', 'Name of {key}', { key })} value={split.specs[key]?.name ?? ''}
                            placeholder={key} onChange={(e) => split.setSpec(key, { name: e.target.value })} />
                        <select className={INPUT} aria-label={t('studio_derive.formula_field_type', 'Type of {key}', { key })} value={split.types[key]}
                            onChange={(e) => split.setSpec(key, { type: e.target.value as (typeof FORMULA_TYPES)[number] })}>
                            {FORMULA_TYPES.map((ty) => <option key={ty} value={ty}>{t(`studio_apps_tables.designer.type_${ty}`, ty)}</option>)}
                        </select>
                    </div>
                );
            })}
        </fieldset>
    );
}

function Preview({ split, from }: { split: SplitFormula; from: string }) {
    const { t } = useTranslation();
    if (!split.keys.length || !split.rows.length) return null;
    return (
        <div className="max-h-72 overflow-auto rounded-md border border-[var(--border-default)]">
            <table className="w-full text-[11px]" data-testid="formula-preview">
                <thead>
                    <tr className="border-b border-[var(--border-default)] text-left text-[var(--text-secondary)]">
                        <th className="px-2 py-1 font-medium">{from}</th>
                        {split.keys.map((k) => <th key={k} className="px-2 py-1 font-medium">{k}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {split.rows.map((r) => (
                        <tr key={r.value} className="border-b last:border-b-0 border-[var(--border-default)]">
                            <td className="max-w-0 truncate px-2 py-0.5 text-[var(--text-tertiary)]">{r.value}</td>
                            {r.error ? <td colSpan={split.keys.length} className="px-2 py-0.5 text-[var(--warning)]">{t('studio_derive.formula_row_failed', 'Fails here: {error}', { error: r.error })}</td>
                                : split.keys.map((k) => <td key={k} className="px-2 py-0.5 text-[var(--text-primary)]">{cell(r.out[k])}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function AskAi({ proposals, goal }: { proposals: Proposals | null; goal: string }) {
    const { t } = useTranslation();
    if (!proposals) return <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.formula_ai_after_save', 'The AI can write the formula once this table is saved.')}</p>;
    return (
        <div className="flex flex-col gap-1">
            <button type="button" className={SMALL_BTN} disabled={proposals.busy} onClick={() => proposals.propose(goal, 'formula')}>
                {proposals.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                {t('studio_derive.formula_ai', 'Let the AI write it')}
            </button>
            {proposals.error ? <p role="alert" className="text-xs text-[var(--error)]">{proposals.error}</p> : null}
        </div>
    );
}

export default function FormulaStep({ before, from, goal, split, proposals }: FormulaStepProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3" data-testid="formula-step">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.formula_label', 'Formula (value is the text of the column)')}</span>
                <textarea className={`${INPUT} font-mono text-xs`} rows={6} value={split.formula} spellCheck={false}
                    onChange={(e) => split.setFormula(e.target.value)} />
            </label>
            {split.error ? <p className="text-xs text-[var(--warning)]" data-testid="formula-error">{split.error}</p> : null}
            <AskAi proposals={proposals} goal={goal} />
            <FieldList split={split} before={before} />
            <Preview split={split} from={from} />
            <details className="text-[11px] text-[var(--text-tertiary)]">
                <summary>{t('studio_derive.formula_functions', 'Functions for splitting text')}</summary>
                <ul className="list-disc pl-4 font-mono">{SCAN_FUNCTION_DOCS.map((d) => <li key={d.name}>{d.signature}</li>)}</ul>
            </details>
        </div>
    );
}
