import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactElement } from 'react';

import useTranslation from '@/hooks/useTranslation';

import { mapFromText, patternsFromText, textFromMap, textFromPatterns } from './deriveModel';
import type { DeriveRule } from './deriveModel';

/**
 * The inputs of one derive rule, per kind. Lists (patterns, a code list) are typed
 * one per line; the text is kept as typed and parsed on every change, so an empty
 * line in the middle of typing is not swallowed.
 */

export const INPUT = 'w-full rounded-md border px-2 py-1.5 text-sm bg-[var(--bg-tertiary)] border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50';
export const LABEL = 'text-xs font-medium text-[var(--text-secondary)]';
const MONO = `${INPUT} font-mono text-xs`;
const SMALL_BTN = 'inline-flex items-center gap-1 self-start rounded-md border px-2 py-1 text-xs border-[var(--border-default)] text-[var(--text-secondary)] disabled:opacity-50';

type Change = (patch: Partial<DeriveRule>) => void;

interface KindProps {
    rule: DeriveRule;
    set: Change;
    disabled?: boolean;
}

const samePatterns = (text: string) => textFromPatterns(patternsFromText(text));

/**
 * A textarea whose lines are a list. `value` is the list as text; `normalize` turns typed
 * text into that form, so the typed text is kept while it means the same list, and is
 * replaced when the list changed from outside (a removed case above this one).
 */
function LinesField({ label, value, onLines, normalize = samePatterns, placeholder, rows = 3, disabled }: {
    label: string; value: string; onLines: (text: string) => void; normalize?: (text: string) => string;
    placeholder?: string; rows?: number; disabled?: boolean;
}) {
    const [text, setText] = useState(value);
    const [seen, setSeen] = useState(value);
    if (seen !== value) {
        setSeen(value);
        if (normalize(text) !== value) setText(value);
    }
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{label}</span>
            <textarea className={MONO} rows={rows} value={text} placeholder={placeholder} disabled={disabled} spellCheck={false}
                onChange={(e) => { setText(e.target.value); onLines(e.target.value); }} />
        </label>
    );
}

function OtherwiseField({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_derive.otherwise', 'When nothing matches (optional)')}</span>
            <input className={INPUT} value={rule.otherwise === undefined || rule.otherwise === null ? '' : String(rule.otherwise)} disabled={disabled}
                onChange={(e) => set({ otherwise: e.target.value === '' ? undefined : e.target.value })} />
        </label>
    );
}

const PICKS = ['first', 'max', 'min', 'sum', 'count', 'join'] as const;

function RegexInputs({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <LinesField label={t('studio_derive.patterns', 'Patterns, one per line (the first that matches wins)')} value={textFromPatterns(rule.patterns)}
                onLines={(text) => set({ patterns: patternsFromText(text) })} placeholder={'(\\d+)\\s*PCS'} disabled={disabled} />
            <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.group', 'Part of the match (0 is all of it)')}</span>
                    <input type="number" min={0} max={9} className={INPUT} value={rule.group ?? 1} disabled={disabled}
                        onChange={(e) => set({ group: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.pick', 'With several matches')}</span>
                    <select className={INPUT} value={rule.pick || 'first'} disabled={disabled} onChange={(e) => set({ pick: e.target.value as DeriveRule['pick'] })}>
                        {PICKS.map((p) => <option key={p} value={p}>{t(`studio_derive.pick_${p}`, p)}</option>)}
                    </select>
                </label>
            </div>
            <OtherwiseField rule={rule} set={set} disabled={disabled} />
            <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.regex_subset', 'Patterns ignore upper and lower case. Look-around and back-references are not supported.')}</p>
        </div>
    );
}

function KeywordsInputs({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    const cases = Array.isArray(rule.cases) ? rule.cases : [];
    const setCase = (i: number, patch: Partial<{ value: unknown; patterns: string[] }>) =>
        set({ cases: cases.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
    return (
        <div className="flex flex-col gap-2">
            {cases.map((c, i) => (
                // The case list has no ids; its order is its identity while it is edited.
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-start gap-2">
                    <input className={INPUT} value={String(c.value ?? '')} disabled={disabled} placeholder={t('studio_derive.case_value', 'Value')}
                        aria-label={t('studio_derive.case_value_n', 'Value {n}', { n: i + 1 })} onChange={(e) => setCase(i, { value: e.target.value })} />
                    <LinesField label={t('studio_derive.case_words', 'Words or patterns, one per line')} value={textFromPatterns(c.patterns)} rows={2}
                        onLines={(text) => setCase(i, { patterns: patternsFromText(text) })} disabled={disabled} />
                    <button type="button" className="mt-1 text-[var(--text-tertiary)]" disabled={disabled} aria-label={t('studio_derive.remove_case', 'Remove this value')}
                        onClick={() => set({ cases: cases.filter((_, j) => j !== i) })}>
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                </div>
            ))}
            <button type="button" className={SMALL_BTN} disabled={disabled} onClick={() => set({ cases: [...cases, { value: '', patterns: [] }] })}>
                <Plus className="h-3 w-3" aria-hidden="true" /> {t('studio_derive.add_case', 'Add a value')}
            </button>
            <OtherwiseField rule={rule} set={set} disabled={disabled} />
        </div>
    );
}

/** Shown 1-based ("1" is the first part, "-1" the last); stored 0-based. */
const shownPosition = (p: number | undefined) => (typeof p !== 'number' ? 1 : p >= 0 ? p + 1 : p);
const storedPosition = (n: number) => (n > 0 ? n - 1 : n);

function SplitInputs({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    return (
        <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.separator', 'Separated by')}</span>
                <input className={INPUT} value={rule.separator ?? ''} disabled={disabled} onChange={(e) => set({ separator: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.position', 'Part (1 is the first, -1 the last)')}</span>
                <input type="number" className={INPUT} value={shownPosition(rule.position)} disabled={disabled}
                    onChange={(e) => { const n = Math.trunc(Number(e.target.value)); set({ position: Number.isFinite(n) && n !== 0 ? storedPosition(n) : undefined }); }} />
            </label>
        </div>
    );
}

function MapInputs({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <LinesField label={t('studio_derive.map_values', 'Codes and labels, one per line: code = label')} value={textFromMap(rule.values)} rows={4}
                onLines={(text) => set({ values: mapFromText(text) })} normalize={(text) => textFromMap(mapFromText(text))} placeholder={'A = earth leakage\nV = supply'} disabled={disabled} />
            <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.split_by', 'Several codes separated by (optional)')}</span>
                    <input className={INPUT} value={rule.splitBy ?? ''} disabled={disabled} onChange={(e) => set({ splitBy: e.target.value || undefined })} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.join', 'Join the labels with')}</span>
                    <input className={INPUT} value={rule.join ?? ', '} disabled={disabled} onChange={(e) => set({ join: e.target.value })} />
                </label>
            </div>
            <OtherwiseField rule={rule} set={set} disabled={disabled} />
        </div>
    );
}

function ExprInput({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_derive.expr', 'Expression (the row’s fields by name)')}</span>
            <input className={`${INPUT} font-mono`} value={rule.expr ?? ''} disabled={disabled} spellCheck={false}
                placeholder="pieces > 1 ? 'set' : 'single'" onChange={(e) => set({ expr: e.target.value })} />
        </label>
    );
}

function CodeInput({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_derive.code', 'Code: derive(row) returns the fields it fills')}</span>
            <textarea className={MONO} rows={6} value={rule.code ?? ''} disabled={disabled} spellCheck={false} onChange={(e) => set({ code: e.target.value })} />
        </label>
    );
}

function FormulaInput({ rule, set, disabled }: KindProps) {
    const { t } = useTranslation();
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_derive.formula', 'Formula: value is the text of the column, the object holds a value per field')}</span>
            <textarea className={MONO} rows={5} value={rule.formula ?? ''} disabled={disabled} spellCheck={false}
                placeholder={'{ maker: word(value, 1), current_a: unit(value, "A") }'} onChange={(e) => set({ formula: e.target.value })} />
        </label>
    );
}

const BY_KIND: Partial<Record<DeriveRule['kind'], (p: KindProps) => ReactElement>> = {
    regex: RegexInputs, keywords: KeywordsInputs, split: SplitInputs, map: MapInputs, expr: ExprInput, code: CodeInput, formula: FormulaInput,
};

/** The kind-specific inputs of a rule (a link rule has none: the wizard made it). */
export default function RuleInputs({ rule, onChange, disabled }: { rule: DeriveRule; onChange: (rule: DeriveRule) => void; disabled?: boolean }) {
    const Inputs = BY_KIND[rule.kind];
    if (!Inputs) return null;
    return <Inputs rule={rule} set={(patch) => onChange({ ...rule, ...patch })} disabled={disabled} />;
}
