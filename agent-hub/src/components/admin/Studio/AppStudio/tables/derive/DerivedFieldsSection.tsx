import { Loader2, Play, Scissors } from 'lucide-react';

import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useDeriveJob, useDeriveRowCount, useStartDeriveRun } from '@/api/queries/studioDerive';
import type { DeriveJob } from '@/api/studioDerive';

import RuleCard from './RuleCard';
import { LABEL } from './RuleInputs';
import { deriveOf, moveRule, withDerive } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const BTN = 'inline-flex items-center gap-1.5 self-start rounded-md border px-2.5 py-1.5 text-xs font-medium border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50';
const BAR = 'h-1 w-40 appearance-none overflow-hidden rounded-full bg-[var(--border-default)] [&::-moz-progress-bar]:bg-[var(--text-secondary)] [&::-webkit-progress-bar]:bg-[var(--border-default)] [&::-webkit-progress-value]:bg-[var(--text-secondary)]';

const num = (n: number | undefined) => (typeof n === 'number' ? n.toLocaleString() : '0');

function jobText(job: DeriveJob, t: TranslateFn): string {
    switch (job.status) {
        case 'running': return t('studio_derive.job_running', 'Filling the stored rows: {done} of {rows}', { done: num(job.done), rows: num(job.rows) });
        case 'done': return t('studio_derive.job_done', 'The stored rows are filled: {changed} of {rows} changed.', { changed: num(job.changed), rows: num(job.rows) })
            + (job.errors ? ` ${t('studio_derive.job_errors', '{n} values could not be worked out and stay empty.', { n: num(job.errors) })}` : '');
        case 'interrupted': return t('studio_derive.job_interrupted', 'Stopped after {done} of {rows} rows. Start it again to finish.', { done: num(job.done), rows: num(job.rows) });
        default: return t('studio_derive.job_failed', 'Filling the stored rows failed. Nothing after the last finished batch was changed.');
    }
}

interface BackfillProps {
    appId: string | null;
    tableId: string;
    /** The table's rules changed in the last save: offer to apply them to the stored rows. */
    offer: boolean;
    /** The table has saved rules: show a job that runs or ran. */
    watch: boolean;
}

/** "Apply to the N existing rows", and the job's progress. */
function Backfill({ appId, tableId, offer, watch }: BackfillProps) {
    const { t } = useTranslation();
    const job = useDeriveJob(appId, tableId, watch || offer);
    const count = useDeriveRowCount(appId, tableId, offer);
    const start = useStartDeriveRun(appId, tableId);
    const current = job.data ?? null;
    const running = current?.status === 'running' || start.isPending;
    const canStart = offer && !running && !start.isSuccess;
    if (!canStart && !current) return null;
    return (
        <div className="flex flex-col gap-1.5" data-testid="derive-backfill">
            {canStart ? (
                <>
                    <p className="text-xs text-[var(--text-secondary)]">{t('studio_derive.offer', 'The rules changed. New and updated rows get the values; the rows already stored keep the old ones until you apply the rules to them.')}</p>
                    <button type="button" className={BTN} onClick={() => start.mutate()}>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        {typeof count.data === 'number'
                            ? t('studio_derive.apply_n', 'Apply to the {n} existing rows', { n: num(count.data) })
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

export interface DerivedFieldsSectionProps {
    table: ModelTable;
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

/** The table's derived fields as compact cards, the wizard that adds them, and the backfill. */
export default function DerivedFieldsSection({ table, onChange, onSplit, appId, isSaved, savedTable, offerBackfill, disabled }: DerivedFieldsSectionProps) {
    const { t } = useTranslation();
    const rules = deriveOf(table);
    const setRules = (next: typeof rules) => onChange(withDerive(table, next));
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_derive.section', 'Derived fields')}>
            <div className="flex items-center justify-between gap-2">
                <span className={LABEL}>{t('studio_derive.section', 'Derived fields')}</span>
                {onSplit ? (
                    <button type="button" className={BTN} onClick={onSplit} disabled={disabled}>
                        <Scissors className="h-3.5 w-3.5" aria-hidden="true" /> {t('studio_derive.split', 'Split a column…')}
                    </button>
                ) : null}
            </div>
            <p className="text-[11px] text-[var(--text-tertiary)]">
                {rules.length
                    ? t('studio_derive.section_hint', 'Worked out from other fields when a file is imported. A rule can read the fields the rules above it fill.')
                    : t('studio_derive.section_empty', 'Fields worked out from another field, such as a category or a size read from a description.')}
            </p>
            {rules.map((rule, i) => (
                <RuleCard key={rule.id} rule={rule} table={table} disabled={disabled}
                    first={i === 0} last={i === rules.length - 1}
                    onChange={(next) => setRules(rules.map((r) => (r.id === rule.id ? next : r)))}
                    onRemove={() => setRules(rules.filter((r) => r.id !== rule.id))}
                    onMove={(delta) => setRules(moveRule(rules, i, delta))} />
            ))}
            {/* Keyed per table: the start's state (done, failed) belongs to the table it ran on. */}
            {isSaved ? <Backfill key={table.id} appId={appId} tableId={table.id} offer={offerBackfill} watch={rules.length > 0 || deriveOf(savedTable).length > 0} /> : null}
        </section>
    );
}
