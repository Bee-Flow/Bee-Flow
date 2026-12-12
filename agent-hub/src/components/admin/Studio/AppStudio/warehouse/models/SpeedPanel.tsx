/**
 * The Speed panel of a model table: a report first and a place to act second. Every index a refresh builds on
 * it, with its columns in words, its size when the database holds it, and why it exists (a learned one names the
 * question it was made for and what it changed). Then the slow questions the product found and what it did about
 * them, the proposals that wait for a person (Apply, Dismiss), and what it left alone on purpose and why. The
 * expert fold pins or removes an index. Nobody has to act here.
 *
 * Summary tables: the summaries of the table with their rows and how many questions they answered; a slow
 * question says when a summary answered it, or was behind; a summary proposal shows what it costs and gains,
 * every number an estimate. Applying one makes the summary table; opened on a summary, the panel names the
 * table it summarises.
 */
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { speedApi } from '@/api/studioWarehouseSpeed';
import type { SlowQuestion, SpeedApi, SpeedChange, SpeedDecision, SpeedIndex, SpeedSummary, SpeedView } from '@/api/studioWarehouseSpeed';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { useModelChange } from './modelTableQueries';
import { columnText, columnsText, countText, decisionText, indexText, learnedText, questionText, secondsText, summaryByText, summaryCostText, type T } from './speedWords';

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const HEADING = 'text-xs font-medium text-[var(--text-primary)]';
const LINE = 'flex flex-col gap-0.5 border-t pt-2 border-[var(--border-default)]';

export interface SpeedPanelProps {
    appId: string;
    tableId: string;
    /** Injectable for tests. */
    api?: SpeedApi;
}

/** The speed of a model table, read again a little after a refresh may have built new indexes. */
function useModelSpeed(api: SpeedApi, appId: string, tableId: string) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: ['studio-warehouse-models', appId, 'speed', tableId],
        queryFn: () => api.speed(appId, tableId),
        enabled: attached && !!appId && !!tableId,
        staleTime: 10_000,
        retry: false,
    }, client);
}

type Act = (change: SpeedChange) => void;

/** Why the index exists, in one sentence (with the measures that asked for it, when known). */
function reasonText(ix: SpeedIndex, t: T, locale?: string): string {
    const measures = ix.measures.join(', ');
    switch (ix.reason) {
        case 'row_id': return t('studio_speed.reason.row_id', 'Every row is found by its own id, by a link and by every change.');
        case 'list': return t('studio_speed.reason.list', 'The newest rows first, for a list of this table.');
        case 'key': return t('studio_speed.reason.key', 'A key of this table: no two rows have the same value here. A refresh whose rows repeat it keeps the old rows.');
        case 'learned': return learnedText(ix.learned, t, locale);
        case 'measure_date': return measures
            ? t('studio_speed.reason.measure_date_named', 'The date field of {measures}: a question about a period reads only that period.', { measures })
            : t('studio_speed.reason.measure_date', 'The date field of a measure: a question about a period reads only that period.');
        case 'link': return measures
            ? t('studio_speed.reason.link_named', 'A link {measures} follows: the rows of one linked thing are found without reading the table.', { measures })
            : t('studio_speed.reason.link', 'A link a measure follows: the rows of one linked thing are found without reading the table.');
        default: return t('studio_speed.reason.person', 'Added by a person who builds this app.');
    }
}

/** A size in the units a person reads: kB, MB, GB. */
/** How the table is stored: per month in parts, or whole because its months are more than the parts a table may have. */
function storageText(storage: NonNullable<SpeedView['storage']>, t: T): string {
    if ('parts' in storage) return countText(t, 'studio_speed.per_month', { one: 'Stored per month, 1 part: a question about a period reads only the months it covers.', other: 'Stored per month, {n} parts: a question about a period reads only the months it covers.' }, storage.parts);
    return t('studio_speed.per_month_capped', 'Stored whole: its rows fall in {n} months, more than the {max} parts a table stored per month may have.', { n: storage.months.toLocaleString(), max: storage.maxParts.toLocaleString() });
}

function sizeText(bytes: number): string {
    const units = ['B', 'kB', 'MB', 'GB', 'TB'];
    let n = bytes;
    let i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

function IndexLine({ ix, t, locale }: { ix: SpeedIndex; t: T; locale?: string }) {
    const kind = ix.unique ? t('studio_speed.kind_unique', 'unique index') : (ix.reason === 'learned' ? t('studio_speed.kind_learned', 'learned index') : t('studio_speed.kind_index', 'index'));
    const where = ix.built === false ? t('studio_speed.not_built', 'built at the next refresh') : (ix.bytes !== null ? sizeText(ix.bytes) : null);
    return (
        <li className={LINE} data-index-reason={ix.reason}>
            <span className="flex flex-wrap items-baseline gap-2">
                <span className="text-sm text-[var(--text-primary)]">{columnsText(ix.columns, t)}</span>
                <span className={MUTED}>{where ? `${kind} · ${where}` : kind}</span>
            </span>
            <span className="text-xs text-[var(--text-secondary)]">{reasonText(ix, t, locale)}</span>
        </li>
    );
}

function SlowLine({ q, t, locale }: { q: SlowQuestion; t: T; locale?: string }) {
    const facts = t('studio_speed.slow_facts', 'typically {p50} · {asked} times, {slow} over the target', { p50: secondsText(q.p50Ms, t, locale), asked: q.asked.toLocaleString(), slow: q.slow.toLocaleString() });
    return (
        <li className={LINE} data-slow-shape={q.shape}>
            <span className="text-sm text-[var(--text-primary)]">{questionText(q.question, t)}</span>
            <span className={MUTED}>{facts}</span>
            <span className="text-xs text-[var(--text-secondary)]">{q.decision ? decisionText(q.decision, t) : t('studio_speed.d.pending', 'Looked at in the next round.')}</span>
            {q.fromSummary && q.answeredBy ? <span className={MUTED} data-answered-by="summary">{t('studio_speed.answered_by', 'Answered {n} times from the summary {name}.', { n: q.fromSummary.toLocaleString(), name: q.answeredBy })}</span> : null}
            {q.behind ? <span className={MUTED}>{t('studio_speed.behind', '{n} times a summary was behind this table, so the table answered.', { n: q.behind.toLocaleString() })}</span> : null}
        </li>
    );
}

function SummaryLine({ s, t }: { s: SpeedSummary; t: T }) {
    const facts = [
        summaryByText(s.level, s.by.map((c) => columnText(c, t)), t),
        ...(s.rows !== null ? [countText(t, 'studio_speed.rows', { one: '1 row', other: '{n} rows' }, s.rows)] : []),
        countText(t, 'studio_speed.sum.answered', { one: 'answered 1 question', other: 'answered {n} questions' }, s.answered),
    ];
    return (
        <li className={LINE} data-summary={s.tableId}>
            <span className="text-sm text-[var(--text-primary)]">{s.name}</span>
            <span className={MUTED}>{facts.join(' · ')}</span>
        </li>
    );
}

function ProposalLine({ d, act, busy, t, locale }: { d: SpeedDecision; act: Act; busy: boolean; t: T; locale?: string }) {
    return (
        <li className={LINE} data-proposal={d.shape}>
            <span className="text-sm text-[var(--text-primary)]">{decisionText(d, t)}</span>
            {d.question ? <span className={MUTED}>{t('studio_speed.for_question', 'For “{q}”', { q: questionText(d.question, t) })}</span> : null}
            {d.summary ? <span className={MUTED} data-summary-cost>{summaryCostText(d, t, locale)}</span> : null}
            <span className="flex gap-2">
                <Button size="sm" disabled={busy || !!d.index?.where} onClick={() => act({ action: 'pin', shape: d.shape })}>{t('studio_speed.apply', 'Apply')}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act({ action: 'dismiss', shape: d.shape })}>{t('studio_speed.dismiss', 'Dismiss')}</Button>
            </span>
        </li>
    );
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
    if (!count) return null;
    return (
        <>
            <h3 className={HEADING}>{title} <span className={MUTED}>{count}</span></h3>
            <ul className="flex flex-col gap-2">{children}</ul>
        </>
    );
}

/** The expert fold: pin a learned index into the data model, remove a learned one or one a person added. */
function ExpertFold({ view, act, busy, t }: { view: SpeedView; act: Act; busy: boolean; t: T }) {
    const editable = view.indexes.filter((ix) => ix.reason === 'learned' || ix.reason === 'person');
    return (
        <details className="flex flex-col gap-2" data-testid="speed-expert">
            <summary className={`${MUTED} cursor-pointer`}>{t('studio_speed.expert', 'Expert: pin or remove an index')}</summary>
            {editable.length ? (
                <ul className="flex flex-col gap-2 pt-2">
                    {editable.map((ix) => (
                        <li key={ix.name} className="flex flex-wrap items-center gap-2">
                            <span className="text-sm text-[var(--text-primary)]">{columnsText(ix.columns, t)}</span>
                            {ix.reason === 'learned' ? <Button size="sm" disabled={busy || !!ix.learned?.index?.where} onClick={() => act({ action: 'pin', index: ix.name })}>{t('studio_speed.pin', 'Pin')}</Button> : null}
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => act({ action: 'remove', index: ix.name })}>{t('studio_speed.remove', 'Remove')}</Button>
                        </li>
                    ))}
                </ul>
            ) : <p className={`${MUTED} pt-2`}>{t('studio_speed.expert_none', 'Only the indexes the product learned and the ones a person added can be changed here.')}</p>}
            <p className={MUTED}>{t('studio_speed.expert_note', 'A pinned index is kept in the data model and never dropped by the product. A removed learned index is not made again for its question.')}</p>
        </details>
    );
}

function Summary({ view, t, locale }: { view: SpeedView; t: T; locale?: string }) {
    const q = view.questions;
    if (!q || !q.asked || !view.budget) return null;
    return <p className="text-sm text-[var(--text-secondary)]">{t('studio_speed.summary', '{asked} questions, {slow} over the target of {target}.', { asked: q.asked.toLocaleString(), slow: q.slow.toLocaleString(), target: secondsText(view.budget.targetMs, t, locale) })}</p>;
}

export default function SpeedPanel({ appId, tableId, api = speedApi }: SpeedPanelProps) {
    const { t, resolvedLocale: locale } = useTranslation();
    const q = useModelSpeed(api, appId, tableId);
    const change = useModelChange(appId, (c: SpeedChange) => (api.change ? api.change(appId, tableId, c) : Promise.reject(new Error('read only'))));
    const act: Act = (c) => change.mutate(c, { onError: () => toast.error(t('studio_speed.change_failed', 'That could not be changed.')) });
    if (q.isError) return <p className={MUTED} role="alert">{t('studio_speed.failed', 'The indexes could not be read.')}</p>;
    if (!q.data) return <p className={MUTED}>{t('studio_speed.loading', 'Reading the indexes…')}</p>;
    const view = q.data;
    const slow = view.slow ?? [];
    const proposals = view.proposals ?? [];
    const left = view.leftAlone ?? [];
    const dismissed = view.dismissed ?? [];
    const summaries = view.summaries ?? [];
    return (
        <section className="flex flex-col gap-2" data-testid="speed-panel" aria-label={t('studio_speed.tab', 'Speed')}>
            <p className={MUTED}>{t('studio_speed.intro', "The product chooses the indexes of this table and builds them at every refresh, before the new rows take the table's place. Nothing here needs you.")}</p>
            {view.rows !== null ? <p className="text-sm text-[var(--text-secondary)]">{countText(t, 'studio_speed.rows', { one: '1 row', other: '{n} rows' }, view.rows)}</p> : null}
            {view.storage ? <p className="text-sm text-[var(--text-secondary)]" data-testid="speed-storage">{storageText(view.storage, t)}</p> : null}
            {view.summaryOf ? <p className="text-sm text-[var(--text-secondary)]" data-summary-of={view.summaryOf.tableId}>{t('studio_speed.summary_of', 'A summary of {name}: measures on {name} read it in place of that table whenever it gives the same answer and is up to date.', { name: view.summaryOf.name })}</p> : null}
            <Summary view={view} t={t} locale={locale} />
            <h3 className={HEADING}>{t('studio_speed.heading', 'What makes it fast')} <span className={MUTED}>{view.indexes.length}</span></h3>
            <ul className="flex flex-col gap-2">
                {view.indexes.map((ix) => <IndexLine key={ix.name} ix={ix} t={t} locale={locale} />)}
            </ul>
            <Section title={t('studio_speed.summaries_heading', 'Summary tables')} count={summaries.length}>
                {summaries.map((x) => <SummaryLine key={x.tableId} s={x} t={t} />)}
            </Section>
            <Section title={t('studio_speed.slow_heading', 'Slow questions found')} count={slow.length}>
                {slow.map((s) => <SlowLine key={s.shape} q={s} t={t} locale={locale} />)}
            </Section>
            <Section title={t('studio_speed.proposals_heading', 'Proposed')} count={proposals.length}>
                {proposals.map((d) => <ProposalLine key={d.shape} d={d} act={act} busy={change.isPending} t={t} locale={locale} />)}
            </Section>
            <Section title={t('studio_speed.left_heading', 'Left alone on purpose')} count={left.length}>
                {left.map((d) => (
                    <li key={d.shape} className={LINE} data-left-reason={d.reason}>
                        <span className="text-xs text-[var(--text-secondary)]">{decisionText(d, t)}</span>
                        {d.question ? <span className={MUTED}>{questionText(d.question, t)}{d.index ? ` · ${indexText(d, t)}` : ''}</span> : null}
                    </li>
                ))}
            </Section>
            <Section title={t('studio_speed.dismissed_heading', 'Dismissed')} count={dismissed.length}>
                {dismissed.map((d) => (
                    <li key={d.shape} className={LINE} data-dismissed={d.shape}>
                        <span className="text-xs text-[var(--text-secondary)]">{decisionText(d, t)}</span>
                        {d.question ? <span className={MUTED}>{questionText(d.question, t)}</span> : null}
                    </li>
                ))}
            </Section>
            {api.change ? <ExpertFold view={view} act={act} busy={change.isPending} t={t} /> : null}
        </section>
    );
}
