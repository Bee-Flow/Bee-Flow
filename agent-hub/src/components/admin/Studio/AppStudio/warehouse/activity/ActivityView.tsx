/**
 * Activity: one list of the runs of an app's Data area and of what waits (server: GET …/warehouse/activity,
 * appStudio/warehouse/activity.mts). It opens from the Tables tab (its toolbar, a card's status, the next-step
 * line, a model table's held rows) in place of the cards, with "‹ Tables" back.
 *
 *   What waits for you   rows a check held back (the three numbers, what they have in common, up to three
 *                        example rows when no column is personal, the measures and screens that read the
 *                        table, and "Let them through" / "Reject them" through the existing decision), values
 *                        in quarantine, and sources and tables whose latest run failed, each with its sentence
 *   Runs                 every load and refresh, newest first, one sentence each with time, counts and how
 *                        long it took; a problem keeps its full sentence under "What to do"; older runs a page
 *                        at a time
 *
 * Filters: a table, a kind, only problems. The api objects are injectable (tests).
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { activityApi } from '@/api/studioWarehouseActivity';
import type { ActivityApi, ActivityExamples, ActivityItem, ActivityKind, ActivityPage, FailedWait, HeldWait, QuarantineWait, WaitingItem } from '@/api/studioWarehouseActivity';
import { modelTablesApi } from '@/api/studioWarehouseModels';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox, Select } from '@/ui/fields';
import { StatusPill } from '@/ui/StatusPill';
import { useModelChange } from '../models/modelTableQueries';
import { durationText, problemText, refusalText } from '../sourcesModel';
import { countsText, itemSentence, patternText, triggerText, waitTitle, whenText } from './activityText';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';
const BOX = 'flex flex-col gap-2 rounded-lg border p-3 border-[var(--border-default)]';
const FOLLOW_MS = 3_000;

export interface ActivityViewProps {
    appId: string;
    /** The tables and sources the table filter offers. */
    tables: Array<{ id: string; name: string }>;
    /** Open filtered on this table or source. */
    initialTableId?: string | null;
    disabled?: boolean;
    back: ReactNode;
    /** Open a table or source the list names. */
    onOpen: (id: string) => void;
    api?: ActivityApi;
    modelsApi?: ModelTablesApi;
}

type Filters = { tableId: string | null; kind: ActivityKind | null; problems: boolean };

const busy = (p: ActivityPage | undefined): boolean => !!p?.items.some((i) => i.outcome === 'running' || i.outcome === 'queued');

function useActivity(api: ActivityApi, appId: string, f: Filters) {
    const { client, attached } = useOptionalQueryClient();
    return useInfiniteQuery({
        queryKey: ['studio-warehouse-models', appId, 'activity', f.tableId ?? '', f.kind ?? '', f.problems],
        queryFn: ({ pageParam }) => api.activity(appId, { tableId: f.tableId, kind: f.kind, problems: f.problems, before: pageParam }),
        initialPageParam: null as string | null,
        getNextPageParam: (last) => last.next,
        enabled: attached && !!appId,
        staleTime: 3_000,
        refetchInterval: (q) => (busy(q.state.data?.pages[0]) ? FOLLOW_MS : false),
        retry: false,
    }, client);
}

export default function ActivityView({ appId, tables, initialTableId = null, disabled = false, back, onOpen, api = activityApi, modelsApi = modelTablesApi }: ActivityViewProps) {
    const { t, resolvedLocale } = useTranslation();
    const [filters, setFilters] = useState<Filters>({ tableId: initialTableId, kind: null, problems: false });
    const q = useActivity(api, appId, filters);
    const pages = q.data?.pages ?? [];
    const first = pages[0];
    const items = pages.flatMap((p) => p.items);
    return (
        <section className="flex flex-col gap-4 p-4" data-testid="activity-view" aria-label={t('studio_activity.title', 'Activity')}>
            <div className="flex flex-wrap items-center gap-3">
                {back}
                <h2 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_activity.title', 'Activity')}</h2>
                <p className={`${MUTED} mr-auto`}>{t('studio_activity.intro', 'Every load and refresh of this app\'s data, newest first, and what waits for you.')}</p>
            </div>
            <FiltersRow filters={filters} tables={tables} t={t} onChange={setFilters} />
            {first ? null : <ReadState error={q.isError ? q.error : null} t={t} />}
            {first ? <Waiting page={first} appId={appId} disabled={disabled} modelsApi={modelsApi} onOpen={onOpen} t={t} locale={resolvedLocale} /> : null}
            {first ? (
                <Runs items={items} filtered={!!(filters.tableId || filters.kind || filters.problems)} t={t} locale={resolvedLocale}
                    more={q.hasNextPage ? <Button size="sm" variant="ghost" busy={q.isFetchingNextPage} onClick={() => { void q.fetchNextPage(); }}>{t('studio_activity.runs.more', 'Show older runs')}</Button> : null} />
            ) : null}
        </section>
    );
}

/** Reading, or why the list could not be read. */
function ReadState({ error, t }: { error: unknown; t: T }) {
    if (error) return <p className="text-xs text-[var(--text-secondary)]" role="alert">{refusalText(error, t) || t('studio_activity.failed_read', 'The activity could not be read.')}</p>;
    return <p className={MUTED}>{t('studio_activity.loading', 'Reading the activity…')}</p>;
}

function FiltersRow({ filters, tables, t, onChange }: { filters: Filters; tables: ActivityViewProps['tables']; t: T; onChange: (f: Filters) => void }) {
    return (
        <div className="flex flex-wrap items-center gap-3" data-testid="activity-filters">
            <Select aria-label={t('studio_activity.filter.table', 'Table')} value={filters.tableId ?? ''} wrapperClassName="w-56"
                onChange={(e) => onChange({ ...filters, tableId: e.target.value || null })}>
                <option value="">{t('studio_activity.filter.all_tables', 'All tables')}</option>
                {tables.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            <Select aria-label={t('studio_activity.filter.kind', 'What')} value={filters.kind ?? ''} wrapperClassName="w-48"
                onChange={(e) => onChange({ ...filters, kind: (e.target.value || null) as ActivityKind | null })}>
                <option value="">{t('studio_activity.filter.kind_all', 'Everything')}</option>
                <option value="load">{t('studio_activity.filter.kind_load', 'Loads')}</option>
                <option value="refresh">{t('studio_activity.filter.kind_refresh', 'Refreshes')}</option>
                <option value="held">{t('studio_activity.filter.kind_held', 'Held refreshes')}</option>
            </Select>
            <label className="inline-flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                <Checkbox checked={filters.problems} onChange={(e) => onChange({ ...filters, problems: e.target.checked })} />
                {t('studio_activity.filter.problems', 'Only problems')}
            </label>
        </div>
    );
}

interface WaitingProps { page: ActivityPage; appId: string; disabled: boolean; modelsApi: ModelTablesApi; onOpen: (id: string) => void; t: T; locale: string }

function Waiting({ page, appId, disabled, modelsApi, onOpen, t, locale }: WaitingProps) {
    const waiting = page.waiting ?? [];
    return (
        <section className="flex flex-col gap-2" data-testid="activity-waiting" aria-label={t('studio_activity.waiting.title', 'What waits for you')}>
            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_activity.waiting.title', 'What waits for you')}</h3>
            {!waiting.length ? (
                <p className={MUTED} role="status">{page.lastRunAt
                    ? t('studio_activity.waiting.none', 'Nothing needs you. Last run {when}, all fine.', { when: whenText(page.lastRunAt, locale) })
                    : t('studio_activity.waiting.none_never', 'Nothing needs you.')}</p>
            ) : (
                <ul className="flex flex-col gap-2">
                    {waiting.map((w) => (
                        <li key={`${w.kind}:${w.tableId}:${'jobId' in w ? w.jobId : ''}`} data-testid="activity-wait" data-kind={w.kind}>
                            <WaitCard w={w} appId={appId} disabled={disabled} modelsApi={modelsApi} onOpen={onOpen} t={t} locale={locale} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

function WaitCard({ w, ...rest }: Omit<WaitingProps, 'page'> & { w: WaitingItem }) {
    const head = (
        <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-sm font-medium text-[var(--text-primary)]">{waitTitle(w, rest.t)}</span>
            {w.since ? <span className={MUTED}>{rest.t('studio_activity.waiting.since', 'since {when}', { when: whenText(w.since, rest.locale) })}</span> : null}
        </div>
    );
    if (w.kind === 'held') return <HeldCard w={w} head={head} {...rest} />;
    if (w.kind === 'quarantine') return <QuarantineCard w={w} head={head} t={rest.t} onOpen={rest.onOpen} />;
    return <FailedCard w={w} head={head} t={rest.t} onOpen={rest.onOpen} />;
}

function Examples({ ex, label }: { ex: ActivityExamples; label: string }) {
    return (
        <table className="w-full text-left text-xs" aria-label={label}>
            <thead><tr>{ex.columns.map((c) => <th key={c.key} className="pr-3 font-medium text-[var(--text-secondary)]">{c.name}</th>)}</tr></thead>
            <tbody>{ex.rows.map((r, i) => <tr key={i}>{ex.columns.map((c) => <td key={c.key} className="pr-3 text-[var(--text-primary)]">{r[c.key] === null ? '' : String(r[c.key])}</td>)}</tr>)}</tbody>
        </table>
    );
}

function Patterns({ w, t }: { w: Pick<QuarantineWait, 'patterns' | 'examples' | 'examplesHidden'>; t: T }) {
    return (
        <>
            {w.patterns.length ? <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm text-[var(--text-secondary)]" data-testid="activity-patterns">{w.patterns.map((p, i) => <li key={i}>{patternText(p, t)}</li>)}</ul> : null}
            {w.examples ? <Examples ex={w.examples} label={t('studio_activity.held.examples', 'Examples')} /> : null}
            {w.examplesHidden ? <p className={MUTED} data-testid="examples-hidden">{t('studio_activity.held.examples_hidden', 'This table holds personal data, so only the counts are shown.')}</p> : null}
        </>
    );
}

function Numbers({ counts, t }: { counts: NonNullable<NonNullable<HeldWait['detail']>['counts']>; t: T }) {
    const cells: Array<[string, string, number]> = [
        ['studio_activity.held.changed', '{n} rows change', counts.changed],
        ['studio_activity.held.added', '{n} rows are new', counts.added],
        ['studio_activity.held.removed', '{n} rows disappear', counts.removed],
    ];
    return (
        <div className="flex flex-col gap-1" data-testid="held-numbers">
            <ul className="flex flex-wrap gap-4 text-sm text-[var(--text-primary)]">{cells.map(([key, en, n]) => <li key={key}>{t(key, en, { n })}</li>)}</ul>
            <p className={MUTED}>{t('studio_activity.held.sizes', 'The new table would have {next} rows; it has {live} now.', { next: counts.rowsNext, live: counts.rowsLive })}</p>
        </div>
    );
}

function Figures({ detail, t }: { detail: NonNullable<HeldWait['detail']>; t: T }) {
    const moved = detail.counts ? detail.counts.changed + detail.counts.added + detail.counts.removed : 0;
    const none = !detail.measures.length && !detail.screens.length;
    return (
        <div className="flex flex-col gap-0.5 text-xs text-[var(--text-secondary)]" data-testid="held-figures">
            <span className="font-medium">{t('studio_activity.held.figures', 'What it does to your figures')}</span>
            {none ? <span>{t('studio_activity.held.figures_none', 'No measure or screen reads this table yet.')}</span> : null}
            {!none && moved ? <span>{t('studio_activity.held.figures_rows', '{n} rows that the figures below read would change.', { n: moved })}</span> : null}
            {detail.measures.length ? <span>{t('studio_activity.held.figures_measures', 'Measures: {names}', { names: detail.measures.join(', ') })}</span> : null}
            {detail.screens.length ? <span>{t('studio_activity.held.figures_screens', 'Screens: {names}', { names: detail.screens.join(', ') })}</span> : null}
        </div>
    );
}

function HeldCard({ w, head, appId, disabled, modelsApi, t }: Omit<WaitingProps, 'page'> & { w: HeldWait; head: ReactNode }) {
    const decide = useModelChange(appId, (decision: 'approve' | 'reject') => modelsApi.decideHeld(appId, w.tableId, decision));
    const send = (decision: 'approve' | 'reject') => decide.mutate(decision, {
        onSuccess: () => toast.success(decision === 'approve'
            ? t('studio_warehouse.held.approved', 'The new rows take the table\'s place in a moment.')
            : t('studio_warehouse.held.rejected', 'The new rows are turned down; the table keeps its rows.')),
        onError: (e) => toast.error(refusalText(e, t)),
    });
    const d = w.detail;
    return (
        <div className={BOX} data-testid="held-wait">
            {head}
            {w.problem ? <p className="text-xs text-[var(--text-secondary)]">{problemText(w.problem, t)}</p> : null}
            {d?.counts ? <Numbers counts={d.counts} t={t} /> : null}
            {d ? <Patterns w={d} t={t} /> : <p className={MUTED}>{t('studio_activity.held.no_detail', 'Open the table to see what the new rows hold.')}</p>}
            {d ? <Figures detail={d} t={t} /> : null}
            <p className={MUTED}>{t('studio_activity.held.keeps', 'Until you decide, the app keeps the current rows. Later refreshes of {table} wait behind this one.', { table: w.table })}</p>
            <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" disabled={disabled} busy={decide.isPending} onClick={() => send('approve')}>{t('studio_activity.held.approve', 'Let them through')}</Button>
                <Button size="sm" variant="ghost" disabled={disabled} busy={decide.isPending} onClick={() => send('reject')}>{t('studio_activity.held.reject', 'Reject them')}</Button>
                <span className={MUTED}>{t('studio_activity.held.reject_note', 'Rejecting keeps the current rows. The next scheduled refresh is tried as usual.')}</span>
            </div>
        </div>
    );
}

function QuarantineCard({ w, head, t, onOpen }: { w: QuarantineWait; head: ReactNode; t: T; onOpen: (id: string) => void }) {
    return (
        <div className={BOX}>
            {head}
            <p className={MUTED}>{t('studio_activity.quarantine.note', 'These values could not be stored; the rest of the rows loaded.')}</p>
            <Patterns w={w} t={t} />
            <div><Button size="sm" variant="ghost" onClick={() => onOpen(w.sourceId ?? w.tableId)}>{t('studio_activity.failed.open', 'Open')}</Button></div>
        </div>
    );
}

function FailedCard({ w, head, t, onOpen }: { w: FailedWait; head: ReactNode; t: T; onOpen: (id: string) => void }) {
    return (
        <div className={BOX}>
            {head}
            {w.problem ? <p className="text-xs text-[var(--text-secondary)]">{problemText(w.problem, t)}</p> : null}
            <div><Button size="sm" variant="ghost" onClick={() => onOpen(w.sourceId ?? w.tableId)}>{t('studio_activity.failed.open', 'Open')}</Button></div>
        </div>
    );
}

type Pill = Parameters<typeof StatusPill>[0]['status'];
const PILL: Record<ActivityItem['outcome'], Pill> = { done: 'done', warned: 'done', held: 'waiting', failed: 'failed', cancelled: 'paused', queued: 'draft', running: 'running' };

function Runs({ items, filtered, more, t, locale }: { items: ActivityItem[]; filtered: boolean; more: ReactNode; t: T; locale: string }) {
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_activity.runs.title', 'Runs')}>
            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_activity.runs.title', 'Runs')}</h3>
            {!items.length ? <p className={MUTED}>{filtered ? t('studio_activity.runs.empty_filtered', 'No runs match these filters.') : t('studio_activity.runs.empty', 'No runs yet.')}</p> : null}
            <ul className="flex flex-col divide-y divide-[var(--border-default)]" data-testid="activity-runs">
                {items.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-start gap-3 py-2" data-testid="activity-run" data-outcome={i.outcome}>
                        <span className={`${MUTED} w-28 shrink-0`}>{whenText(i.at, locale)}</span>
                        <StatusPill status={PILL[i.outcome]} />
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="text-sm text-[var(--text-primary)]">{[itemSentence(i, t), triggerText(i, t)].filter(Boolean).join(' ')}</span>
                            <span className={MUTED}>{[countsText(i, t), durationText(i.durationMs)].filter(Boolean).join(' · ')}</span>
                            {i.problem && i.outcome !== 'done' ? (
                                <details className={MUTED}>
                                    <summary className="cursor-pointer">{t('studio_activity.item.details', 'What to do')}</summary>
                                    <p className="mt-1">{problemText(i.problem, t)}</p>
                                </details>
                            ) : null}
                        </div>
                    </li>
                ))}
            </ul>
            {more}
        </section>
    );
}
