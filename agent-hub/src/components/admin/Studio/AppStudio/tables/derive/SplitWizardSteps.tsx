import { Loader2 } from 'lucide-react';
import { useState } from 'react';

import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DeriveDryRun } from '@/api/studioDerive';

import { INPUT, LABEL } from './RuleInputs';
import { deriveOf, modelChanges } from './deriveModel';
import type { DeriveRule } from './deriveModel';
import { detailsSetsOf, offersDetails } from './detailsTable';
import { ruleLine } from './wizardModel';
import type { ModelTable } from '../tablesManagerModel';

// ── Step 3: where the values go ────────────────────────────────────────────

export type DestinationKind = 'fields' | 'details';

export interface DestinationStepProps {
    table: ModelTable;
    /** How many fields the wizard makes (a details table is offered from a number on). */
    newFields: number;
    destination: DestinationKind;
    onDestination: (kind: DestinationKind) => void;
    detailsName: string;
    onDetailsName: (name: string) => void;
    /** Fields whose values can become rows of a list table ("Make a list of the values"). */
    keys: string[];
    links: Record<string, string>;
    onLinks: (links: Record<string, string>) => void;
}

function Choice({ checked, onPick, title, hint }: { checked: boolean; onPick: () => void; title: string; hint: string }) {
    return (
        <label className="flex items-start gap-2 rounded-md border px-2 py-2 border-[var(--border-default)]">
            <input type="radio" name="split-destination" className="mt-0.5" checked={checked} onChange={onPick} />
            <span className="flex flex-col gap-0.5 text-sm text-[var(--text-primary)]">
                {title}
                <span className="text-[11px] text-[var(--text-tertiary)]">{hint}</span>
            </span>
        </label>
    );
}

function ListTables({ table, keys, links, onLinks }: Pick<DestinationStepProps, 'table' | 'keys' | 'links' | 'onLinks'>) {
    const { t } = useTranslation();
    const nameOf = (key: string) => (table.fields || []).find((f) => f.key === key)?.name || key;
    const toggle = (key: string, on: boolean) => {
        const next = { ...links };
        if (on) next[key] = nameOf(key); else delete next[key];
        onLinks(next);
    };
    if (!keys.length) return <p className="text-xs text-[var(--text-tertiary)]">{t('studio_derive.no_linkable', 'None of these fields holds text, so they all stay fields of this table.')}</p>;
    return (
        <>
            <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.list_intro', 'Each different value becomes a row of a new table, and this table links to it.')}</p>
            {keys.map((key) => (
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
            ))}
        </>
    );
}

export function DestinationStep(props: DestinationStepProps) {
    const { t } = useTranslation();
    const { newFields, destination, onDestination, detailsName, onDetailsName } = props;
    const [advanced, setAdvanced] = useState(Object.keys(props.links).length > 0);
    const offered = offersDetails(newFields) || destination === 'details';
    return (
        <div className="flex flex-col gap-3">
            {offered ? (
                <fieldset className="flex flex-col gap-2">
                    <legend className={`${LABEL} mb-1`}>{t('studio_derive.destination_ask', 'Where should the new fields go?')}</legend>
                    <Choice checked={destination === 'fields'} onPick={() => onDestination('fields')} title={t('studio_derive.dest_fields', 'Fields on this table')}
                        hint={t('studio_derive.dest_fields_hint', 'The values sit next to the column they come from.')} />
                    <Choice checked={destination === 'details'} onPick={() => onDestination('details')} title={t('studio_derive.dest_details', 'A separate details table')}
                        hint={t('studio_derive.dest_details_hint', 'One row per row of this table, holding the new fields. Keeps this table narrow when there are many fields.')} />
                    {destination === 'details' ? (
                        <label className="flex flex-col gap-1 pl-6">
                            <span className={LABEL}>{t('studio_derive.details_name', 'Name of the details table')}</span>
                            <input className={INPUT} value={detailsName} onChange={(e) => onDetailsName(e.target.value)} />
                        </label>
                    ) : null}
                </fieldset>
            ) : <p className="text-xs text-[var(--text-secondary)]">{t('studio_derive.dest_fields_only', 'The new fields go on this table, next to the column they come from.')}</p>}
            <button type="button" className="self-start text-[11px] text-[var(--text-tertiary)] underline" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
                {t('studio_derive.make_list', 'Make a list of the values')}
            </button>
            {advanced ? <ListTables table={props.table} keys={props.keys} links={props.links} onLinks={props.onLinks} /> : null}
        </div>
    );
}

// ── Step 4: review ─────────────────────────────────────────────────────────

function ReviewList({ title, items: all }: { title: string; items: string[] }) {
    // A field with a fallback rule reads the same line twice: once is enough.
    const items = [...new Set(all)];
    if (!items.length) return null;
    return (
        <div className="flex flex-col gap-1">
            <span className={LABEL}>{title}</span>
            <ul className="list-disc pl-4 text-xs text-[var(--text-primary)]">{items.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
    );
}

export interface DryRunState {
    data: DeriveDryRun | null;
    loading: boolean;
    error: string | null;
    /** The table is not on the server yet: nothing to count. */
    unavailable: boolean;
}

function dryRunText(dry: DryRunState, t: TranslateFn): string | null {
    if (dry.unavailable) return null;
    if (dry.loading) return t('studio_derive.counting', 'Counting the stored rows it fills…');
    if (dry.error) return t('studio_derive.count_failed', 'The stored rows could not be counted: {error}', { error: dry.error });
    if (!dry.data) return null;
    const { wouldChange, total, rows } = dry.data;
    if (!total) return t('studio_derive.no_rows_yet', 'The table holds no rows yet: rows get their values as they come in.');
    const text = t('studio_derive.fills_rows', 'Fills values in {changed} of {total} stored rows.', { changed: wouldChange.toLocaleString(), total: total.toLocaleString() });
    return rows < total ? `${text} ${t('studio_derive.counted_first', '(Counted on the first {n}.)', { n: rows.toLocaleString() })}` : text;
}

/** The rules the wizard adds, on the table and in a new details set. */
function newRulesOf(before: ModelTable | undefined, after: ModelTable | undefined): DeriveRule[] {
    const old = new Set([...deriveOf(before), ...detailsSetsOf(before).flatMap((s) => s.rules)].map((r) => r.id));
    return [...deriveOf(after), ...detailsSetsOf(after).flatMap((s) => s.rules)].filter((r) => !old.has(r.id));
}

export function ReviewStep({ before, after, tableId, error, dryRun }: { before: ModelTable[]; after: ModelTable[]; tableId: string; error?: string; dryRun: DryRunState }) {
    const { t } = useTranslation();
    if (error) return <p role="alert" className="text-sm text-[var(--error)]">{error}</p>;
    const changes = modelChanges(before, after, tableId);
    const tableName = (tb: ModelTable) => tb.name || tb.key;
    const fieldName = (e: { table: ModelTable; field: { name?: string; key?: string; type?: string } }) => `${tableName(e.table)}: ${e.field.name || e.field.key} (${t(`studio_apps_tables.designer.type_${e.field.type}`, String(e.field.type))})`;
    const holder = after.find((tb) => tb.id === tableId);
    const counted = dryRunText(dryRun, t);
    const allFields: ModelTable = { id: tableId, key: '', fields: after.flatMap((tb) => tb.fields || []) };
    return (
        <div className="flex flex-col gap-3" data-testid="split-review">
            <ReviewList title={t('studio_derive.review_tables', 'New tables')} items={changes.newTables.map(tableName)} />
            <ReviewList title={t('studio_derive.review_fields', 'New fields')} items={[...changes.newFields, ...changes.newTables.flatMap((tb) => (tb.fields || []).filter((f) => f.type !== 'relation').map((field) => ({ table: tb, field })))].map(fieldName)} />
            <ReviewList title={t('studio_derive.review_relations', 'New links')}
                items={changes.newRelations.map((e) => t('studio_derive.review_relation', '{from} links to {to}', { from: `${tableName(e.table)}: ${e.field.name || e.field.key}`, to: e.target ? tableName(e.target) : '?' }))} />
            <ReviewList title={t('studio_derive.review_how', 'How they are found')} items={newRulesOf(before.find((tb) => tb.id === tableId), holder).map((r) => ruleLine(r, allFields, t))} />
            {counted ? (
                <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-primary)]" role="status" data-testid="split-dry-run">
                    {dryRun.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}{counted}
                </p>
            ) : null}
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_derive.review_after_save', 'This changes the draft. When you save, the stored rows are filled in the background, and every row saved or imported after that gets its values straight away.')}
            </p>
        </div>
    );
}
