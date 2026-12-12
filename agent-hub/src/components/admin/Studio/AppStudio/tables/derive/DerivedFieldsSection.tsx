import { Loader2, Play, Scissors } from 'lucide-react';

import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useDeriveJob, useDeriveRowCount, useStartDeriveRun } from '@/api/queries/studioDerive';
import type { DeriveJob, DerivePending } from '@/api/studioDerive';

import RuleCard from './RuleCard';
import { LABEL } from './RuleInputs';
import { deriveOf, moveRule, withDerive } from './deriveModel';
import type { DeriveRule } from './deriveModel';
import { detailsSetsOf } from './detailsTable';
import type { DetailsSet } from './detailsTable';
import type { ModelTable } from '../tablesManagerModel';
import { useMayDo } from '../../collab/buildRights';
import OwnerPart from '../../collab/OwnerPart';

const BTN = 'inline-flex items-center gap-1.5 self-start rounded-md border px-2.5 py-1.5 text-xs font-medium border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50';
const BAR = 'h-1 w-40 appearance-none overflow-hidden rounded-full bg-[var(--border-default)] [&::-moz-progress-bar]:bg-[var(--text-secondary)] [&::-webkit-progress-bar]:bg-[var(--border-default)] [&::-webkit-progress-value]:bg-[var(--text-secondary)]';

const num = (n: number | undefined) => (typeof n === 'number' ? n.toLocaleString() : '0');

function jobText(job: DeriveJob, t: TranslateFn): string {
    switch (job.status) {
        case 'running': return t('studio_derive.job_running', 'Filling the stored rows: {done} of {rows}', { done: num(job.done), rows: num(job.rows) });
        case 'done': return t('studio_derive.job_done', 'The stored rows are filled: {changed} of {rows} changed.', { changed: num(job.changed), rows: num(job.rows) })
            + (job.errors ? ` ${t('studio_derive.job_errors', '{n} values could not be worked out and stay empty.', { n: num(job.errors) })}` : '');
        case 'interrupted': return t('studio_derive.job_interrupted', 'Stopped after {done} of {rows} rows. Start it again to finish.', { done: num(job.done), rows: num(job.rows) });
        default: return failedText(job, t);
    }
}

/** Why a job failed: the step it stopped in, when the server says. */
function failedText(job: DeriveJob, t: TranslateFn): string {
    switch (job.failedStep) {
        case 'read': return t('studio_derive.job_failed_read', 'Filling the stored rows stopped while reading them. The rows it changed until then keep their new values; start it again to do the rest.');
        case 'rules': return t('studio_derive.job_failed_rules', 'Filling the stored rows stopped while running the rules over a batch of rows. The rows it changed until then keep their new values; start it again to do the rest.');
        case 'write': return t('studio_derive.job_failed_write', 'Filling the stored rows stopped while writing the changed rows into the table. The rows it changed until then keep their new values; start it again to do the rest.');
        case 'details': return t('studio_derive.job_failed_details', 'Filling the stored rows stopped while writing the rows of a details table. The rows it changed until then keep their new values; start it again to do the rest.');
        case 'unavailable': return t('studio_derive.job_failed_unavailable', 'A rule could not run over a whole batch of rows (no free sandbox slot, or a linked table refused new rows). The rows changed until then keep their new values; start it again to do the rest.');
        default: return t('studio_derive.job_failed', 'Filling the stored rows failed. Nothing after the last finished batch was changed.');
    }
}

/** Why the stored rows may lack values: the rules changed since they were last filled, or a save could not work some out. */
function offerText(pending: DerivePending | null, t: TranslateFn): string {
    if (pending?.stale && !pending.rulesChanged) return t('studio_derive.offer_stale', 'Some rows could not be worked out when they were saved. They are filled again in the background, or now.');
    return t('studio_derive.offer_changed', 'The rules changed after the stored rows were last filled. Rows saved from now on get their values straight away; the stored rows get them when the rules are applied to them.');
}

interface BackfillProps {
    appId: string | null;
    tableId: string;
    /** The table's rules changed in the last save: offer to apply them to the stored rows. */
    offer: boolean;
    /** The table has saved rules: show a job that runs or ran, and what the server says is not filled yet. */
    watch: boolean;
}

/** The job, what the server says is not filled yet, the row count and the start, for one table. */
function useBackfill({ appId, tableId, offer, watch }: BackfillProps) {
    const status = useDeriveJob(appId, tableId, watch || offer);
    const current = status.data?.job ?? null;
    const pending = status.data?.pending ?? null;
    const wanted = offer || !!pending?.rulesChanged || !!pending?.stale;
    const count = useDeriveRowCount(appId, tableId, wanted);
    const start = useStartDeriveRun(appId, tableId);
    const running = current?.status === 'running' || start.isPending;
    return { current, pending, count: count.data, start, canStart: wanted && !running && !start.isSuccess };
}

/** "Apply to the N existing rows", and the job's progress. */
function Backfill(props: BackfillProps) {
    const { t } = useTranslation();
    const { current, pending, count, start, canStart } = useBackfill(props);
    if (!canStart && !current) return null;
    return (
        <div className="flex flex-col gap-1.5" data-testid="derive-backfill">
            {canStart ? (
                <>
                    <p className="text-xs text-[var(--text-secondary)]">{offerText(pending, t)}</p>
                    <button type="button" className={BTN} onClick={() => start.mutate()}>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        {typeof count === 'number'
                            ? t('studio_derive.apply_n', 'Apply to the {n} existing rows', { n: num(count) })
                            : t('studio_derive.apply_all', 'Apply to the existing rows')}
                    </button>
                </>
            ) : null}
            {start.isError ? <p role="alert" className="text-xs text-[var(--error)]">{start.error?.message}</p> : null}
            {current ? <JobLine job={current} /> : null}
        </div>
    );
}

function JobLine({ job }: { job: DeriveJob }) {
    const { t } = useTranslation();
    const running = job.status === 'running';
    return (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]" role="status">
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{jobText(job, t)}</span>
            {running && job.rows > 0 ? <progress className={BAR} max={job.rows} value={job.done} /> : null}
        </div>
    );
}

/** The table's fields together with those of a details table: what the rules of a details set read and fill. */
function withDetailsFields(table: ModelTable, details: ModelTable | undefined): ModelTable {
    const have = new Set((table.fields || []).map((f) => f.key));
    const extra = (details?.fields || []).filter((f) => f.type !== 'relation' && !have.has(f.key));
    return { ...table, fields: [...(table.fields || []), ...extra] };
}

/** The rules of one details set, under the details table's name; removing the last rule removes the set. */
function DetailsSetRules({ table, tables, set, onSet, disabled }: { table: ModelTable; tables: ModelTable[]; set: DetailsSet; onSet: (rules: DeriveRule[]) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const details = tables.find((tb) => tb.id === set.destination.table);
    const shown = withDetailsFields(table, details);
    return (
        <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">{t('studio_derive.details_set', 'Into the table {table}', { table: details?.name || details?.key || set.destination.table })}</span>
            {set.rules.map((rule) => (
                <RuleCard key={rule.id} rule={rule} table={shown} disabled={disabled}
                    onChange={(next) => onSet(set.rules.map((r) => (r.id === rule.id ? next : r)))}
                    onRemove={() => onSet(set.rules.filter((r) => r.id !== rule.id))} />
            ))}
        </div>
    );
}

/** The table with the rules of one details set replaced (a set without rules goes; no sets left removes the key). */
function withDetailsRules(table: ModelTable, setId: string, rules: DeriveRule[]): ModelTable {
    const sets = detailsSetsOf(table).flatMap((s) => (s.id !== setId ? [s] : rules.length ? [{ ...s, rules }] : []));
    const { deriveDetails: _drop, ...rest } = table;
    return sets.length ? { ...rest, deriveDetails: sets } : rest;
}

export interface DerivedFieldsSectionProps {
    table: ModelTable;
    /** Every table of the draft model (a details table's name and fields). */
    tables?: ModelTable[];
    onChange: (table: ModelTable) => void;
    /** Opens the "Split a column" wizard on this table. */
    onSplit: (() => void) | null;
    appId: string | null;
    /** The table exists on the server. */
    isSaved: boolean;
    /** The table's saved copy (the rules the server runs now). */
    savedTable: ModelTable | null;
    offerBackfill: boolean;
    disabled?: boolean;
}

/**
 * The table's derived fields as compact cards, the wizard that adds them, and the backfill. The
 * wizard and the backfill run the owner's derive routes (`data_manage`): a builder edits the rules,
 * and one line says who splits a column and fills the stored rows.
 */
export default function DerivedFieldsSection({ table, tables = [], onChange, onSplit, appId, isSaved, savedTable, offerBackfill, disabled }: DerivedFieldsSectionProps) {
    const { t } = useTranslation();
    const rules = deriveOf(table);
    const sets = detailsSetsOf(table);
    const setRules = (next: typeof rules) => onChange(withDerive(table, next));
    const hasRules = rules.length > 0 || sets.length > 0;
    const manages = useMayDo('data_manage');
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_derive.section', 'Derived fields')}>
            <div className="flex items-center justify-between gap-2">
                <span className={LABEL}>{t('studio_derive.section', 'Derived fields')}</span>
                {onSplit && manages ? (
                    <button type="button" className={BTN} onClick={onSplit} disabled={disabled}>
                        <Scissors className="h-3.5 w-3.5" aria-hidden="true" /> {t('studio_derive.split', 'Split a column…')}
                    </button>
                ) : null}
            </div>
            <p className="text-[11px] text-[var(--text-tertiary)]">
                {hasRules
                    ? t('studio_derive.section_hint_sync', 'Worked out from other fields whenever a row is saved or imported. A rule can read the fields the rules above it fill.')
                    : t('studio_derive.section_empty', 'Fields worked out from another field, such as a category or a size read from a description.')}
            </p>
            {rules.map((rule, i) => (
                <RuleCard key={rule.id} rule={rule} table={table} disabled={disabled}
                    first={i === 0} last={i === rules.length - 1}
                    onChange={(next) => setRules(rules.map((r) => (r.id === rule.id ? next : r)))}
                    onRemove={() => setRules(rules.filter((r) => r.id !== rule.id))}
                    onMove={(delta) => setRules(moveRule(rules, i, delta))} />
            ))}
            {sets.map((set) => <DetailsSetRules key={set.id} table={table} tables={tables} set={set} disabled={disabled} onSet={(next) => onChange(withDetailsRules(table, set.id, next))} />)}
            {/* Keyed per table: the start's state (done, failed) belongs to the table it ran on. */}
            {!manages ? <OwnerPart text={t('studio_derive.owner_only', 'The owner of the app splits a column into new fields and fills the stored rows with the rules.')} /> : null}
            {isSaved && manages ? <Backfill key={table.id} appId={appId} tableId={table.id} offer={offerBackfill} watch={hasRules || deriveOf(savedTable).length > 0 || detailsSetsOf(savedTable).length > 0} /> : null}
        </section>
    );
}
