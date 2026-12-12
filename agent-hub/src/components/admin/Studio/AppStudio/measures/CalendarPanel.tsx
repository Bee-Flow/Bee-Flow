/**
 * The app's calendar, in a panel on the right (ui/Drawer). A person makes, changes and removes it
 * here by hand: its time zone, the month its fiscal year starts in, the day its week starts on and
 * its years, with what that makes of the year (its fiscal quarters) before saving. Saved through
 * the data model save (useModelSave): a change of the zone moves the app's days, so the save asks
 * to confirm it first; a removal names the screens whose comparisons rest on it first.
 *
 * The drawer's head holds the ONE AI button, "Edit" ("Bewerken"), which drafts a request about the
 * calendar in the builder chat.
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Drawer } from '@/ui/Drawer';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import AskAiButton from '../inspector/AskAiButton';
import useAskAi from '../inspector/useAskAi';
import useDatasets from '../bi/useDatasets';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';
import type { CalendarDraft } from './calendarModel';
import { WEEK_STARTS, appZone, calendarDraftOf, calendarFromDraft, calendarProblems, calendarView, fiscalQuarters, monthName, timeZoneChoices, weekdayName, withCalendar } from './calendarModel';
import type { MeasureModel } from './measuresModel';
import { screensUsingCalendar } from './measureEdit';
import { variantDatasetIds } from './variantModel';
import { Labelled } from './MeasureForm';
import useModelSave from './useModelSave';
import AckDialog from './AckDialog';
import CalendarDataSpan from './CalendarDataSpan';

export interface CalendarPanelProps {
    appId?: string | null;
    open: boolean;
    model: MeasureModel | null | undefined;
    definition?: unknown;
    disabled?: boolean;
    onClose: () => void;
}

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

function CalendarForm({ draft, disabled, onChange }: { draft: CalendarDraft; disabled: boolean; onChange: (d: CalendarDraft) => void }) {
    const { t, locale } = useTranslation();
    return (
        <div className="flex flex-col gap-3" data-testid="calendar-form">
            <Labelled label={t('studio_measures.calendar_zone', 'Time zone')}>
                <Select value={draft.timeZone} disabled={disabled} onChange={(e) => onChange({ ...draft, timeZone: e.target.value })}>
                    {timeZoneChoices(draft.timeZone).map((z) => <option key={z} value={z}>{z}</option>)}
                </Select>
            </Labelled>
            <Labelled label={t('studio_measures.calendar_fiscal_start', 'Fiscal year starts in')}>
                <Select value={String(draft.fiscalYearStartMonth)} disabled={disabled} onChange={(e) => onChange({ ...draft, fiscalYearStartMonth: Number(e.target.value) })}>
                    {MONTHS.map((m) => <option key={m} value={m}>{monthName(m, locale)}</option>)}
                </Select>
            </Labelled>
            <Labelled label={t('studio_measures.calendar_week_start', 'Week starts on')}>
                <Select value={draft.weekStart} disabled={disabled} onChange={(e) => onChange({ ...draft, weekStart: e.target.value })}>
                    {WEEK_STARTS.map((w) => <option key={w} value={w}>{weekdayName(w, locale)}</option>)}
                </Select>
            </Labelled>
            {/* Two equal columns that may shrink: two bare inputs side by side kept their browser width (20 characters each) and the second ran off the panel. */}
            <div className="grid grid-cols-2 gap-3" data-testid="calendar-years">
                <Labelled label={t('studio_measures.calendar_first_year', 'First year')}>
                    <TextField className="w-full" inputMode="numeric" value={draft.firstYear} disabled={disabled} placeholder="1990" onChange={(e) => onChange({ ...draft, firstYear: e.target.value })} />
                </Labelled>
                <Labelled label={t('studio_measures.calendar_last_year', 'Last year')}>
                    <TextField className="w-full" inputMode="numeric" value={draft.lastYear} disabled={disabled} placeholder={String(new Date().getFullYear() + 10)} onChange={(e) => onChange({ ...draft, lastYear: e.target.value })} />
                </Labelled>
            </div>
        </div>
    );
}

/** What the draft makes of the year, before it is saved. */
function CalendarPreview({ draft }: { draft: CalendarDraft }) {
    const { t, locale } = useTranslation();
    return (
        <section className="flex flex-col gap-1" data-testid="calendar-preview">
            <h3 className="text-xs font-medium text-[var(--ui-text-muted)]">{t('studio_measures.calendar_preview', 'The fiscal year')}</h3>
            <ul className="flex flex-col gap-0.5 text-sm text-[var(--text-primary)]">
                {fiscalQuarters(draft.fiscalYearStartMonth, locale).map((q) => (
                    <li key={q.quarter}>{t('studio_measures.calendar_quarter', 'Quarter {n}: {from} to {to}', { n: q.quarter, from: q.from, to: q.to })}</li>
                ))}
            </ul>
        </section>
    );
}

function problemText(p: ReturnType<typeof calendarProblems>[number], t: ReturnType<typeof useTranslation>['t']): string {
    if (p === 'zone') return t('studio_measures.calendar_bad_zone', 'Write a time zone by its name, such as Europe/Amsterdam.');
    if (p === 'year') return t('studio_measures.calendar_bad_year', 'Write a year with four digits.');
    return t('studio_measures.calendar_bad_order', 'The last year comes before the first.');
}

/** What the draft makes of the year, and which dates of the app fall outside its years; else what it lacks. */
function DraftOutcome({ appId, model, draft, problems }: { appId?: string | null; model: MeasureModel | null | undefined; draft: CalendarDraft; problems: ReturnType<typeof calendarProblems> }) {
    const { t } = useTranslation();
    if (problems.length) return <p className="text-sm text-[var(--ui-text-muted)]">{problemText(problems[0], t)}</p>;
    return (
        <>
            <CalendarPreview draft={draft} />
            <CalendarDataSpan appId={appId} model={model} firstYear={draft.firstYear} lastYear={draft.lastYear} />
        </>
    );
}

export default function CalendarPanel({ appId = null, open, model, definition, disabled = false, onClose }: CalendarPanelProps) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    const saver = useModelSave(appId);
    const { datasets } = useDatasets(open ? appId : null);
    // A new calendar starts in the zone the app counts its days in now (its format's), as the builder's does.
    const [draft, setDraft] = useState<CalendarDraft>(() => calendarDraftOf(model, appZone(definition)));
    const [confirmRemove, setConfirmRemove] = useState(false);
    const [confirmCreate, setConfirmCreate] = useState(false);
    // The calendar is no object of its own: only the whole save, the owner's, changes it (collab/buildRights.ts `data_manage`).
    const manages = useMayDo('data_manage');
    if (!open) return null;
    const exists = !!calendarView(model);
    const editable = !disabled && !!appId && manages;
    const problems = calendarProblems(draft);
    const draftInChat = () => {
        askAi(exists ? t('studio_measures.calendar_ask_ai_prompt', 'Change the app\'s calendar: ') : t('studio_measures.calendar_ask_ai_new', 'Make the app\'s calendar: '));
        onClose();
    };
    const store = async () => { if (await saver.save((m) => withCalendar(m, calendarFromDraft(draft)))) onClose(); };
    // A new calendar in another zone than the app's moves its days: confirmed first, like a change of zone.
    const save = async () => { if (!exists && draft.timeZone.trim() !== appZone(definition)) setConfirmCreate(true); else await store(); };
    const remove = async () => {
        const ok = await saver.save((m) => withCalendar(m, null));
        setConfirmRemove(false);
        if (ok) onClose();
    };
    const usedOn = screensUsingCalendar(definition, variantDatasetIds(datasets));
    const footer = editable ? (
        <div className="flex items-center gap-2">
            <Button variant="primary" busy={saver.saving} disabled={problems.length > 0} onClick={() => { void save(); }}>
                {exists ? t('studio_measures.save', 'Save') : t('studio_measures.calendar_make', 'Make the calendar')}
            </Button>
            {exists ? <Button variant="danger" disabled={saver.saving} onClick={() => setConfirmRemove(true)}>{t('studio_measures.remove', 'Remove')}</Button> : null}
        </div>
    ) : undefined;
    const editButton = <AskAiButton onClick={draftInChat} disabled={disabled}>{t('studio_measures.edit', 'Edit')}</AskAiButton>;
    return (
        <Drawer open size="wide" onClose={onClose} title={t('studio_measures.calendar_group', 'Calendar')} headerActions={editButton} footer={footer}>
            <div className="flex flex-col gap-4" data-testid="calendar-panel">
                {exists ? null : (
                    <p className="text-sm text-[var(--ui-text-muted)]">
                        {t('studio_measures.calendar_intro', 'With a calendar, a split by month shows every month (an empty month as 0), and measures compare with the previous period or year.')}
                    </p>
                )}
                {manages ? null : <OwnerPart text={t('studio_measures.calendar_owner_only', 'The owner of the app makes, changes and removes its calendar.')} />}
                <CalendarForm draft={draft} disabled={!editable} onChange={(d) => { setDraft(d); saver.clearError(); }} />
                <DraftOutcome appId={appId} model={model} draft={draft} problems={problems} />
                {saver.error ? <p className="text-sm text-[var(--ui-danger)]" role="alert">{saver.error}</p> : null}
            </div>
            <ConfirmDialog
                open={confirmRemove}
                destructive
                title={t('studio_measures.calendar_remove_title', 'Remove the calendar?')}
                description={usedOn.length
                    ? t('studio_measures.calendar_remove_used', 'These screens compare periods with it and will show nothing in their place until you change them: {names}.', { names: usedOn.join(', ') })
                    : t('studio_measures.calendar_remove_unused', 'No screen of the app compares periods with it.')}
                confirmLabel={t('studio_measures.remove', 'Remove')}
                cancelLabel={t('studio_measures.cancel', 'Cancel')}
                onConfirm={remove}
                onCancel={() => setConfirmRemove(false)}
            />
            <ConfirmDialog
                open={confirmCreate}
                title={t('studio_measures.calendar_zone_title', 'Change the time zone?')}
                description={t('studio_measures.calendar_new_zone_text', 'The app now counts its days in {from}. With this calendar every date is counted as a day in {zone}, so totals per day, month and year can move.', { from: appZone(definition), zone: draft.timeZone.trim() })}
                confirmLabel={t('studio_measures.calendar_make', 'Make the calendar')}
                cancelLabel={t('studio_measures.cancel', 'Cancel')}
                onConfirm={async () => { setConfirmCreate(false); await store(); }}
                onCancel={() => setConfirmCreate(false)}
            />
            <AckDialog lines={saver.ack} zone={draft.timeZone.trim()} onConfirm={async () => { if (await saver.confirmAck()) onClose(); }} onCancel={saver.cancelAck} />
        </Drawer>
    );
}
