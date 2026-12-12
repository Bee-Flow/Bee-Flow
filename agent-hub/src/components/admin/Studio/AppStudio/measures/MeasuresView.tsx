/**
 * The Models tab of the data view: the group Calendar (the app's calendar, which splits by date
 * and time comparisons read) and the group Measures (every measure of the data model, per table,
 * with its rule). A click opens a panel on the right (CalendarPanel, MeasureDetail) where a
 * person changes it by hand, with its numbers before saving; its one AI button drafts a change in
 * the builder chat instead. An empty group offers to make the first one by hand, next to that one
 * AI button. The builder sets both as well (app_set_calendar, app_upsert_measure). A measure's
 * row shows its value now (this year to date), which opens the rows behind it, and its time
 * switches under its rule; a version of a measure hangs under it and follows its switches.
 * Several measures selected get one switch on for all (BulkVariantBar).
 */
import { useState } from 'react';
import { CalendarDays, Plus, Search, Sigma } from 'lucide-react';
import { measureWriter } from './measureFormat';
import MeasureReport from './MeasureReport';
import type { DashboardSource } from '../creation/dashboardModel';
import MeasureStarter from './MeasureStarter';
import './measureWorkspace.css';
import { useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import AskAiButton from '../inspector/AskAiButton';
import useAskAi from '../inspector/useAskAi';
import CalendarPanel from './CalendarPanel';
import { calendarView, monthName, weekdayName } from './calendarModel';
import type { CalendarView } from './calendarModel';
import MeasureDetail from './MeasureDetail';
import { measuresByTable } from './measuresModel';
import { ruleInWords } from './ruleWords';
import type { Measure } from './measuresModel';
import useMeasureModel from './useMeasureModel';
import type { MeasureModel } from './measuresModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { MeasureDraft } from './measureEdit';
import { versionDraftOf } from './measureEdit';
import type { Drill } from './MeasureRowsPanel';
import BulkVariantBar from './BulkVariantBar';
import { readCurrentValues } from './measureApi';
import { currentValueRead, parentOf, switchesOf, variantLabel, withVersionsUnder } from './timeVariantModel';

export interface MeasuresViewProps {
    appId: string | null;
    /** The app's definition: which screens read a measure, a variant or the calendar. */
    definition?: unknown;
    disabled?: boolean;
    onTables?: () => void;
    onDashboard?: (source: DashboardSource) => void;
}

const GROUP_HEAD = 'px-2 py-1 text-sm font-semibold text-[var(--text-primary)]';
const ROW = 'flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-tertiary)]';

/** An empty group: what it is for, a button to make the first one by hand, and the one AI button. */
function EmptyGroup({ text, make, ask, disabled, testId }: { text: string; make: { label: string; onClick: () => void }; ask: () => void; disabled: boolean; testId: string }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2 px-2 py-1" data-testid={testId}>
            <p className="text-sm text-[var(--ui-text-muted)]">{text}</p>
            <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" disabled={disabled} onClick={make.onClick}>{make.label}</Button>
                <AskAiButton onClick={ask} disabled={disabled}>{t('studio_workspace.draft_ai', 'Draft with AI')}</AskAiButton>
            </div>
        </div>
    );
}

/** The group Calendar: the app's calendar as one row, or what one is for with a button to make it. */
function CalendarGroup({ calendar, disabled, onOpen }: { calendar: CalendarView | null; disabled: boolean; onOpen: () => void }) {
    const { t, locale } = useTranslation();
    const askAi = useAskAi();
    return (
        <section className="studio-measure-calendar" data-testid="calendar-group">
            <h3 className={GROUP_HEAD}><CalendarDays size={17} aria-hidden />{t('studio_measures.calendar_group', 'Calendar')}</h3>
            {calendar ? (
                <button type="button" onClick={onOpen} data-testid="calendar-row" className={ROW}>
                    <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-primary)]">{calendar.timeZone}</span>
                    <span className="shrink-0 truncate text-xs text-[var(--text-tertiary)]">
                        {t('studio_measures.calendar_fiscal_start', 'Fiscal year starts in')} {monthName(calendar.fiscalYearStartMonth, locale)}
                        {' · '}{t('studio_measures.calendar_week_starts_on', 'week starts on {day}', { day: weekdayName(calendar.weekStart, locale) })}
                        {' · '}{calendar.firstYear}–{calendar.lastYear}
                    </span>
                </button>
            ) : (
                <EmptyGroup
                    testId="calendar-row"
                    text={t('studio_measures.calendar_none_hand', 'No calendar yet. With one, a split by month shows every month (an empty month as 0), and measures compare with the previous period or year.')}
                    make={{ label: t('studio_measures.calendar_make', 'Make the calendar'), onClick: onOpen }}
                    ask={() => askAi(t('studio_measures.calendar_ask_ai_new', 'Make the app\'s calendar: '))}
                    disabled={disabled}
                />
            )}
        </section>
    );
}

/** A new panel (with a fresh form) per measure opened, and for a new one. */
const panelKey = (open: Measure | null, creating: boolean, template: MeasureDraft | null): string => (open ? open.id || open.key : creating ? `new:${template?.versionOf ?? ''}` : 'none');

/** Every measure's value now, in one batch (a read that is refused is left out). */
function useCurrentValues(appId: string | null, model: MeasureModel | null | undefined) {
    const hasCalendar = !!calendarView(model);
    const reads = measuresByTable(model).flatMap((g) => g.measures).map((m) => currentValueRead(m, hasCalendar));
    const key = JSON.stringify(reads);
    return useQuery({
        queryKey: ['studio-measure-current', appId, key],
        queryFn: ({ signal }) => readCurrentValues(String(appId), reads, signal),
        enabled: !!appId && reads.length > 0,
        retry: false,
        staleTime: 60_000,
    });
}

/** The line under a measure: its switches, or the measure a version follows. */
function switchLine(m: Measure, model: MeasureModel | null | undefined, t: TranslateFn): string {
    const parent = parentOf(m, model);
    if (parent) return t('studio_measures.tv_row_follows', 'follows {name}', { name: parent.name || parent.key });
    const on = switchesOf(m, model);
    return on.length ? on.map((v) => variantLabel(v, t)).join(' · ') : '';
}

interface RowProps {
    m: Measure;
    depth: 0 | 1;
    model: MeasureModel | null | undefined;
    value: number | null | undefined;
    definition?: unknown;
    selected: boolean;
    onSelect: (on: boolean) => void;
    onOpen: (drill: Drill | null) => void;
}

function MeasureRow({ m, depth, model, value, selected, onSelect, onOpen, definition }: RowProps) {
    const { t, locale } = useTranslation();
    const line = switchLine(m, model, t);
    const name = m.name || m.key;
    const hasRange = !!calendarView(model) && !!m.dateField;
    const drill: Drill = { title: hasRange ? t('studio_measures.now_title', '{name}, this year to date', { name }) : name, read: { measure: m.key, ...(hasRange ? { range: 'thisYear' } : {}) } };
    return (
        <li className={`flex items-start gap-2 ${depth ? 'pl-6' : ''}`}>
            <input type="checkbox" className="mt-2.5" checked={selected} aria-label={t('studio_measures.select_measure', 'Select {name}', { name })} onChange={(e) => onSelect(e.target.checked)} />
            <button type="button" onClick={() => onOpen(null)} data-testid="measure-row" className={`${ROW} min-w-0 flex-1 flex-wrap`}>
                <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-primary)]">{depth ? '↳ ' : ''}{name}</span>
                <span className="shrink-0 truncate text-xs text-[var(--text-tertiary)]">{ruleInWords(m, model, t)}</span>
                {line ? <span className="w-full truncate text-xs text-[var(--text-tertiary)]" data-testid="measure-row-variants">{line}</span> : null}
            </button>
            {typeof value === 'number' ? (
                <button type="button" className="mt-1.5 shrink-0 text-sm tabular-nums text-[var(--text-primary)] hover:underline" data-testid="measure-now"
                    aria-label={t('studio_measures.now_rows', 'The rows behind {name}', { name })} onClick={() => onOpen(drill)}>
                    {measureWriter(m.format, locale, definition)(value)}
                </button>
            ) : null}
        </li>
    );
}

interface MeasureListProps {
    onDashboard?: MeasuresViewProps['onDashboard'];
    groups: ReturnType<typeof measuresByTable>;
    model: RowProps['model'];
    definition?: unknown;
    selected: string[];
    values?: Record<string, number | null>;
    select: (key: string, on: boolean) => void;
    openMeasure: (measure: Measure, drill: Drill | null) => void;
}

function MeasureList({ groups, model, definition, selected, values, select, openMeasure, onDashboard }: MeasureListProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const match = query.trim().toLocaleLowerCase();
    const shown = groups.map((group) => ({
        ...group,
        measures: group.measures.filter((m) => [group.label, m.name, m.key, ruleInWords(m, model, t)].some((word) => word?.toLocaleLowerCase().includes(match))),
    })).filter((g) => g.measures.length);
    if (!groups.length) return null;
    return (
        <div className="studio-measure-list">
            <label className="studio-search">
                <Search size={16} aria-hidden />
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                    aria-label={t('studio_workspace.measure_search', 'Find a measure or table')} placeholder={t('studio_workspace.measure_search', 'Find a measure or table')} />
            </label>
            {!shown.length && <p role="status">{t('studio_workspace.no_measures', 'No matching measures.')}</p>}
            {shown.map((group) => (
                <section key={group.table ?? '__calc'} className="studio-measure-group">
                    <header>
                        <h4 className="min-w-0 truncate text-[var(--text-secondary)]">
                            {group.table ? group.label : t('studio_measures.calcs', 'Calculations')}
                        </h4>
                        <MeasureReport group={group} model={model} onDashboard={onDashboard} />
                    </header>
                    <ul aria-label={t('studio_measures.list_aria', 'Measures of this app')} className="flex flex-col">
                        {withVersionsUnder(group.measures).map(({ measure: m, depth }) => (
                            <MeasureRow key={m.key} m={m} depth={depth} model={model} definition={definition} value={values?.[m.key]}
                                selected={selected.includes(m.key)} onSelect={(on) => select(m.key, on)} onOpen={(rows) => openMeasure(m, rows)} />
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    );
}

export default function MeasuresView({ appId, definition, disabled = false, onTables, onDashboard }: MeasuresViewProps) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    const q = useMeasureModel(appId);
    const values = useCurrentValues(appId, q.data);
    const [open, setOpen] = useState<Measure | null>(null);
    const [creating, setCreating] = useState(false);
    const [template, setTemplate] = useState<MeasureDraft | null>(null);
    const [drill, setDrill] = useState<Drill | null>(null);
    const [selected, setSelected] = useState<string[]>([]);
    const [calendarOpen, setCalendarOpen] = useState(false);
    const groups = measuresByTable(q.data);
    const calendar = calendarView(q.data);
    const newMeasure = (from: MeasureDraft | null = null) => { setOpen(null); setDrill(null); setTemplate(from); setCreating(true); };
    const openMeasure = (m: Measure, rows: Drill | null) => { setCreating(false); setTemplate(null); setDrill(rows); setOpen(m); };
    const select = (key: string, on: boolean) => setSelected(on ? [...selected, key] : selected.filter((k) => k !== key));
    return (
        <div className="studio-data-content studio-measures" data-editor-view="models">
            <div className="studio-command">
                <div>
                    <h2>{t('studio_table.map.measures_tab', 'Measures')}</h2>
                    <p>{t('studio_workspace.measure_intro', 'Define a calculation once and reuse it across charts, reports and app screens.')}</p>
                </div>
                {q.isSuccess && groups.length ? <Button icon={Plus} variant="primary" disabled={disabled} onClick={() => newMeasure()}>{t('studio_measures.new', 'New measure')}</Button> : null}
            </div>
            {selected.length ? <BulkVariantBar appId={appId} selected={selected} model={q.data} definition={definition} disabled={disabled} onDone={() => setSelected([])} /> : null}
            <div className="studio-measure-layout">
                {q.isLoading ? <p className="p-2 text-sm text-[var(--ui-text-muted)]">{t('studio_measures.loading', 'Loading…')}</p> : null}
                {q.isError ? <p className="p-2 text-sm text-[var(--ui-danger)]" role="alert">{t('studio_measures.load_failed', 'The measures could not be read.')}</p> : null}
                <section className="min-w-0">
                {q.isSuccess ? <h3 className={GROUP_HEAD}><Sigma size={17} aria-hidden />{t('studio_workspace.measure_collection', 'Saved measures')}</h3> : null}
                {q.isSuccess && groups.length === 0 ? (
                    <EmptyGroup
                        testId="measures-empty"
                        text={t('studio_measures.empty_hand', 'No measures yet: a number the app counts the same way everywhere, such as revenue per month or open orders.')}
                        make={{ label: t('studio_measures.make_first', 'Make the first measure'), onClick: () => newMeasure() }}
                        ask={() => askAi(t('studio_measures.ask_ai_new', 'Make a measure: '))}
                        disabled={disabled}
                    />
                ) : null}
                <MeasureList groups={groups} model={q.data} definition={definition} selected={selected} values={values.data} select={select} openMeasure={openMeasure}
                    onDashboard={disabled ? undefined : onDashboard} />
                </section>
                {q.isSuccess && <aside>
                    <MeasureStarter model={q.data} disabled={disabled} onNew={newMeasure} onTables={onTables} />
                    <CalendarGroup calendar={calendar} disabled={disabled} onOpen={() => setCalendarOpen(true)} />
                </aside>}
            </div>
            <MeasureDetail
                key={panelKey(open, creating, template)}
                appId={appId}
                measure={open}
                creating={creating}
                model={q.data}
                definition={definition}
                disabled={disabled}
                template={template}
                initialDrill={drill}
                onAddVersion={(parent) => newMeasure(versionDraftOf(parent, q.data))}
                onClose={() => { setOpen(null); setCreating(false); setTemplate(null); setDrill(null); }}
            />
            {calendarOpen ? <CalendarPanel appId={appId} open model={q.data} definition={definition} disabled={disabled} onClose={() => setCalendarOpen(false)} /> : null}
        </div>
    );
}
