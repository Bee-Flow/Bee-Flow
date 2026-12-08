import { Loader2, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';

import useTranslation from '@/hooks/useTranslation';
import type { DeriveTryResult, SampleRow } from '@/api/studioDerive';

import RuleCard from './RuleCard';
import type { CreateField } from './RuleCard';
import { INPUT, LABEL } from './RuleInputs';
import { HAND_KINDS, kindLabel, modelChanges, newRule, ruleSummary, sourceFields } from './deriveModel';
import type { DeriveKind, DeriveRule } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const SMALL_BTN = 'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50';

// ── Step 1: the source field and its sample values ─────────────────────────

interface SourceStepProps {
    table: ModelTable;
    from: string;
    onFrom: (key: string) => void;
    samples: SampleRow[];
    loading: boolean;
    /** No stored or file rows to show: the person types a few examples. */
    typed: string;
    onTyped: ((text: string) => void) | null;
}

export function SourceStep({ table, from, onFrom, samples, loading, typed, onTyped }: SourceStepProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_derive.source_field', 'The column to split')}</span>
                <select className={INPUT} value={from} onChange={(e) => onFrom(e.target.value)} aria-label={t('studio_derive.source_field', 'The column to split')}>
                    <option value="">{t('studio_derive.choose_field', 'Choose a field…')}</option>
                    {sourceFields(table).map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </select>
            </label>
            {from && loading ? (
                <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-tertiary)]"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t('studio_derive.loading_samples', 'Reading values…')}</p>
            ) : null}
            {from && samples.length ? (
                <div className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.samples', 'Values in this column ({n})', { n: samples.length })}</span>
                    <ul className="max-h-72 overflow-y-auto rounded-md border text-xs border-[var(--border-default)]" data-testid="sample-values">
                        {samples.map((row) => <li key={String(row[from])} className="truncate border-b px-2 py-1 last:border-b-0 border-[var(--border-default)] text-[var(--text-primary)]">{String(row[from])}</li>)}
                    </ul>
                </div>
            ) : null}
            {from && !loading && !samples.length && onTyped ? (
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.typed_samples', 'No stored values yet. Type a few examples, one per line')}</span>
                    <textarea className={`${INPUT} font-mono text-xs`} rows={5} value={typed} onChange={(e) => onTyped(e.target.value)} />
                </label>
            ) : null}
        </div>
    );
}

// ── Step 2: the rules, by hand or proposed ─────────────────────────────────

export interface PreviewState {
    result: DeriveTryResult | null;
    loading: boolean;
    failed: boolean;
    /** The preview needs the table to exist on the server. */
    unavailable: boolean;
}

interface RulesStepProps {
    table: ModelTable;
    from: string;
    rules: DeriveRule[];
    onRules: (rules: DeriveRule[]) => void;
    onCreateField: CreateField;
    preview: PreviewState;
    propose: { run: (goal: string) => void; busy: boolean; error: string | null } | null;
}

function AddRuleBar({ from, onAdd, propose }: { from: string; onAdd: (rule: DeriveRule) => void; propose: RulesStepProps['propose'] }) {
    const { t } = useTranslation();
    const [kind, setKind] = useState<DeriveKind>('regex');
    const [goal, setGoal] = useState('');
    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_derive.kind', 'Kind')}</span>
                    <select className={INPUT} value={kind} onChange={(e) => setKind(e.target.value as DeriveKind)} aria-label={t('studio_derive.kind', 'Kind')}>
                        {HAND_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k, t)}</option>)}
                    </select>
                </label>
                <button type="button" className={SMALL_BTN} onClick={() => onAdd(newRule(kind, from))}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t('studio_derive.add_rule', 'Add a field')}
                </button>
            </div>
            {propose ? (
                <div className="flex flex-wrap items-end gap-2">
                    <label className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className={LABEL}>{t('studio_derive.goal', 'What should come out of it? (optional)')}</span>
                        <input className={INPUT} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={t('studio_derive.goal_placeholder', 'category, number of pieces, size')} />
                    </label>
                    <button type="button" className={SMALL_BTN} disabled={propose.busy} onClick={() => propose.run(goal)}>
                        {propose.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                        {t('studio_derive.propose', 'Propose')}
                    </button>
                </div>
            ) : null}
            {propose?.error ? <p role="alert" className="text-xs text-[var(--error)]">{propose.error}</p> : null}
        </div>
    );
}

export function RulesStep({ table, from, rules, onRules, onCreateField, preview, propose }: RulesStepProps) {
    const { t } = useTranslation();
    const set = (i: number, rule: DeriveRule) => onRules(rules.map((r, j) => (j === i ? rule : r)));
    return (
        <div className="flex flex-col gap-3">
            <AddRuleBar from={from} onAdd={(rule) => onRules([...rules, rule])} propose={propose} />
            {preview.unavailable ? <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.preview_after_save', 'The preview shows once this table is saved.')}</p> : null}
            {rules.length ? null : <p className="text-xs text-[var(--text-tertiary)]">{t('studio_derive.no_rules_yet', 'Add a field by hand, or let the model propose them.')}</p>}
            {rules.map((rule, i) => (
                <RuleCard key={rule.id} rule={rule} table={table} defaultOpen disabled={false}
                    onChange={(next) => set(i, next)} onCreateField={onCreateField}
                    onRemove={() => onRules(rules.filter((r) => r.id !== rule.id))}
                    preview={preview.unavailable ? null : { result: preview.result, loading: preview.loading, failed: preview.failed }} />
            ))}
        </div>
    );
}

// ── Step 3: where the values go ────────────────────────────────────────────

export function DestinationStep({ table, keys, links, onLinks }: { table: ModelTable; keys: string[]; links: Record<string, string>; onLinks: (links: Record<string, string>) => void }) {
    const { t } = useTranslation();
    const nameOf = (key: string) => (table.fields || []).find((f) => f.key === key)?.name || key;
    const toggle = (key: string, on: boolean) => {
        const next = { ...links };
        if (on) next[key] = nameOf(key); else delete next[key];
        onLinks(next);
    };
    return (
        <div className="flex flex-col gap-3">
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_derive.destination_intro', 'The values go into fields of this table. A value that repeats a lot (a supplier, a category) can also get its own table: each distinct value becomes a row there, and this table links to it.')}
            </p>
            {keys.length ? keys.map((key) => (
                <div key={key} className="flex flex-col gap-1.5 rounded-md border px-2 py-2 border-[var(--border-default)]">
                    <label className="inline-flex items-center gap-2 text-sm text-[var(--text-primary)]">
                        <input type="checkbox" checked={key in links} onChange={(e) => toggle(key, e.target.checked)} />
                        {t('studio_derive.make_table', 'A table of the values of {field}', { field: nameOf(key) })}
                    </label>
                    {key in links ? (
                        <label className="flex flex-col gap-1 pl-6">
                            <span className={LABEL}>{t('studio_derive.table_name', 'Name of the new table')}</span>
                            <input className={INPUT} value={links[key]} onChange={(e) => onLinks({ ...links, [key]: e.target.value })}
                                aria-label={t('studio_derive.table_name_for', 'Name of the table for {field}', { field: nameOf(key) })} />
                        </label>
                    ) : null}
                </div>
            )) : <p className="text-xs text-[var(--text-tertiary)]">{t('studio_derive.no_linkable', 'None of these fields holds text, so they all stay fields of this table.')}</p>}
        </div>
    );
}

// ── Step 4: review ─────────────────────────────────────────────────────────

function ReviewList({ title, items }: { title: string; items: string[] }) {
    if (!items.length) return null;
    return (
        <div className="flex flex-col gap-1">
            <span className={LABEL}>{title}</span>
            <ul className="list-disc pl-4 text-xs text-[var(--text-primary)]">{items.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
    );
}

export function ReviewStep({ before, after, tableId, error }: { before: ModelTable[]; after: ModelTable[]; tableId: string; error?: string }) {
    const { t } = useTranslation();
    if (error) return <p role="alert" className="text-sm text-[var(--error)]">{error}</p>;
    const changes = modelChanges(before, after, tableId);
    const tableName = (tb: ModelTable) => tb.name || tb.key;
    return (
        <div className="flex flex-col gap-3" data-testid="split-review">
            <ReviewList title={t('studio_derive.review_tables', 'New tables')} items={changes.newTables.map(tableName)} />
            <ReviewList title={t('studio_derive.review_fields', 'New fields')} items={changes.newFields.map((e) => `${tableName(e.table)}.${e.field.key}`)} />
            <ReviewList title={t('studio_derive.review_relations', 'New links')}
                items={changes.newRelations.map((e) => t('studio_derive.review_relation', '{from} links to {to}', { from: `${tableName(e.table)}.${e.field.key}`, to: e.target ? tableName(e.target) : '?' }))} />
            <ReviewList title={t('studio_derive.review_rules', 'New rules')} items={changes.newRules.map((r) => ruleSummary(r, t))} />
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_derive.review_note', 'This changes the draft. Save changes to create the fields and tables; new rows get the values from then on, and you can then fill in the rows already stored.')}
            </p>
        </div>
    );
}
