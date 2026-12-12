/**
 * The Models tab of the data view: the group Calendar (the app's calendar, which splits by date
 * and time comparisons read) and the group Measures (every measure of the data model, per table,
 * with its rule). A click opens a panel on the right (CalendarPanel, MeasureDetail) where a
 * person changes it by hand, with its numbers before saving; its one AI button drafts a change in
 * the builder chat instead. An empty group offers to make the first one by hand, next to that one
 * AI button. The builder sets both as well (app_set_calendar, app_upsert_measure).
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import AskAiButton from '../inspector/AskAiButton';
import useAskAi from '../inspector/useAskAi';
import CalendarPanel from './CalendarPanel';
import { calendarView, monthName } from './calendarModel';
import type { CalendarView } from './calendarModel';
import MeasureDetail from './MeasureDetail';
import { measuresByTable } from './measuresModel';
import { ruleInWords } from './ruleWords';
import type { Measure } from './measuresModel';
import useMeasureModel from './useMeasureModel';

export interface MeasuresViewProps {
    appId: string | null;
    /** The app's definition: which screens read a measure, a variant or the calendar. */
    definition?: unknown;
    disabled?: boolean;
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
                <AskAiButton onClick={ask} disabled={disabled}>{t('studio_measures.edit', 'Edit')}</AskAiButton>
            </div>
        </div>
    );
}

/** The group Calendar: the app's calendar as one row, or what one is for with a button to make it. */
function CalendarGroup({ calendar, disabled, onOpen }: { calendar: CalendarView | null; disabled: boolean; onOpen: () => void }) {
    const { t, locale } = useTranslation();
    const askAi = useAskAi();
    return (
        <section className="mb-4" data-testid="calendar-group">
            <h3 className={GROUP_HEAD}>{t('studio_measures.calendar_group', 'Calendar')}</h3>
            {calendar ? (
                <button type="button" onClick={onOpen} data-testid="calendar-row" className={ROW}>
                    <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-primary)]">{calendar.timeZone}</span>
                    <span className="shrink-0 truncate text-xs text-[var(--text-tertiary)]">
                        {t('studio_measures.calendar_fiscal_start', 'Fiscal year starts in')} {monthName(calendar.fiscalYearStartMonth, locale)}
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
const panelKey = (open: Measure | null, creating: boolean): string => (open ? open.id || open.key : creating ? 'new' : 'none');

export default function MeasuresView({ appId, definition, disabled = false }: MeasuresViewProps) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    const q = useMeasureModel(appId);
    const [open, setOpen] = useState<Measure | null>(null);
    const [creating, setCreating] = useState(false);
    const [calendarOpen, setCalendarOpen] = useState(false);
    const groups = measuresByTable(q.data);
    const calendar = calendarView(q.data);
    const newMeasure = () => { setOpen(null); setCreating(true); };
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-editor-view="models">
            <div className="flex items-center gap-2 border-b border-[var(--border-default)] px-4 py-2">
                <h2 className="flex-1 text-sm font-semibold text-[var(--text-primary)]">{t('studio_measures.models', 'Models')}</h2>
                {q.isSuccess && groups.length ? <Button size="sm" variant="secondary" disabled={disabled} onClick={newMeasure}>{t('studio_measures.new', 'New measure')}</Button> : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {q.isLoading ? <p className="p-2 text-sm text-[var(--ui-text-muted)]">{t('studio_measures.loading', 'Loading…')}</p> : null}
                {q.isError ? <p className="p-2 text-sm text-[var(--ui-danger)]" role="alert">{t('studio_measures.load_failed', 'The measures could not be read.')}</p> : null}
                {q.isSuccess ? <CalendarGroup calendar={calendar} disabled={disabled} onOpen={() => setCalendarOpen(true)} /> : null}
                {q.isSuccess ? <h3 className={GROUP_HEAD}>{t('studio_measures.group', 'Measures')}</h3> : null}
                {q.isSuccess && groups.length === 0 ? (
                    <EmptyGroup
                        testId="measures-empty"
                        text={t('studio_measures.empty_hand', 'No measures yet: a number the app counts the same way everywhere, such as revenue per month or open orders.')}
                        make={{ label: t('studio_measures.make_first', 'Make the first measure'), onClick: newMeasure }}
                        ask={() => askAi(t('studio_measures.ask_ai_new', 'Make a measure: '))}
                        disabled={disabled}
                    />
                ) : null}
                {groups.map((group) => (
                    <section key={group.table ?? '__calc'} className="mb-3">
                        <h4 className="px-2 py-1 text-xs font-medium text-[var(--text-secondary)]">
                            {group.table ? group.label : t('studio_measures.calcs', 'Calculations')}
                        </h4>
                        <ul aria-label={t('studio_measures.list_aria', 'Measures of this app')} className="flex flex-col">
                            {group.measures.map((m) => (
                                <li key={m.key}>
                                    <button type="button" onClick={() => { setCreating(false); setOpen(m); }} data-testid="measure-row" className={ROW}>
                                        <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-primary)]">{m.name || m.key}</span>
                                        <span className="shrink-0 truncate text-xs text-[var(--text-tertiary)]">{ruleInWords(m, q.data, t)}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </section>
                ))}
            </div>
            <MeasureDetail
                key={panelKey(open, creating)}
                appId={appId}
                measure={open}
                creating={creating}
                model={q.data}
                definition={definition}
                disabled={disabled}
                onClose={() => { setOpen(null); setCreating(false); }}
            />
            {calendarOpen ? <CalendarPanel appId={appId} open model={q.data} definition={definition} disabled={disabled} onClose={() => setCalendarOpen(false)} /> : null}
        </div>
    );
}
