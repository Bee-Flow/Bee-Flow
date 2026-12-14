/**
 * "When", the second row of a task's Settings (./CoworkTaskSettings.tsx), opened: every start the server supports,
 * with what each needs. On a schedule (how often, the date, the time, the days), a new e-mail (the mail app, from
 * whom, the subject), after another task, a new row in a
 * table, a new file in a folder, or a webhook (its address is made on save, and shown once with Copy).
 *
 * A new time is saved at once. Another kind of start for a task with fixed steps is "Save and test". Pausing is not
 * here: it is in the task's header.
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import CoworkTimeField from '../CoworkTimeField';
import { TaskMailStart, useTaskMailStart } from './TaskMailStart';
import ScheduleDays from '../ScheduleDays';
import { useRefreshAt } from '../useStartGuard';
import { ENTER } from '../coworkMotion';
import { cadenceLine, nextRunLine } from '../coworkSchedule';
import { midSentence, momentInSentence } from '../coworkFormat';
import { whenLine } from '../coworkOverviewModel';
import { REPEATS, clockProblem, nextRunOf, onChosenDays, otherZone, withDate, type Repeat, type StartChoiceKind, type TaskDraft } from './coworkTaskSettingsModel';
import { SaveBar } from './taskRows';
import { BTN_LINK, BTN_PRIMARY, BTN_QUIET, FIELD, LABEL, META, ROW_ACTIONS } from './taskUi';
import { useSettingRow, type SettingRowForm } from './useTaskSettingsSave';
import { useOwnCoworks, useReadableTables, type HookAddress, type StartState } from '@/api/coworkStart';
import type { CoworkItem } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { useAvailableProviders } from '@/hooks/useAvailableProviders';

type Set = (patch: Partial<TaskDraft>) => void;

const KINDS: Array<[StartChoiceKind, string, string]> = [
    ['schedule', 'cowork_task.when.schedule', 'On a schedule'],
    ['email', 'cowork_task.when.email', 'When a new e-mail arrives'],
    ['after', 'cowork_task.when.after', 'After another assignment finishes'],
    ['row', 'cowork_task.when.row', 'When a table gets a new row'],
    ['file', 'cowork_task.when.file', 'When a new file lands in a folder'],
    ['webhook', 'cowork_task.when.webhook', 'When another system calls it (webhook)'],
];

const REPEAT_WORDS: Record<Repeat, [string, string]> = {
    '': ['cowork_task.repeat.once', 'Once'],
    hourly: ['cowork_task.repeat.hourly', 'Every hour'],
    daily: ['cowork_task.repeat.daily', 'Every day'],
    weekdays: ['cowork_task.repeat.weekdays', 'Weekdays'],
    weekly: ['cowork_task.repeat.weekly', 'On chosen days'],
    biweekly: ['cowork_task.repeat.biweekly', 'Every two weeks'],
    monthly: ['cowork_task.repeat.monthly', 'Every month'],
    quarterly: ['cowork_task.repeat.quarterly', 'Every quarter'],
    yearly: ['cowork_task.repeat.yearly', 'Every year'],
};

const kindWords = (kind: StartChoiceKind, t: TranslateFn): string => {
    const found = KINDS.find((k) => k[0] === kind) ?? KINDS[0];
    return t(found[1], found[2]);
};

/** When the task starts, in plain words, as the When row shows it while closed. */
export function whenWords(item: CoworkItem, start: StartState | null | undefined, t: TranslateFn): string {
    switch (start?.kind) {
        case 'after_cowork': return t('cowork_task.head.after', "After '{title}' finishes", { title: start.after?.title || t('cowork_task.head.untitled', 'Untitled assignment') });
        case 'row': return kindWords('row', t);
        case 'webhook': return kindWords('webhook', t);
        case 'file': return start.inFolder ? t('cowork_task.when.file_in', 'When a new file lands in {folder}', { folder: start.inFolder }) : kindWords('file', t);
        default: return whenLine(item, t);
    }
}

/** A row of fields. A Field grows along it (its 160px is a width), so a Field always sits in one, never loose in the form's column. */
const FIELD_ROW = 'flex flex-wrap gap-3';

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
    return (
        <div className="flex-[1_1_160px] min-w-0 flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{label}</label>
            {children}
            {hint && <span className={META}>{hint}</span>}
        </div>
    );
}

function StartDate({ draft, set, id, t }: { draft: TaskDraft; set: Set; id: string; t: TranslateFn }) {
    const required = withDate(draft.repeat);
    const label = !required ? t('cowork_routines.schedule.optional_start', 'From date (optional)')
        : draft.repeat === '' ? t('cowork_task.when.on', 'On') : t('cowork_task.when.from', 'Starting on');
    return <Field id={id} label={label}>
        <input id={id} type="date" className={FIELD} value={required || draft.deferred ? draft.date : ''}
            onChange={({ target: { value } }) => set(required ? { date: value } : { date: value, deferred: !!value })} />
    </Field>;
}

function Schedule({ draft, set, id, t }: { draft: TaskDraft; set: Set; id: string; t: TranslateFn }) {
    const zone = draft.repeat === 'hourly' ? null : otherZone(draft);
    return (
        <>
            <div className={FIELD_ROW}>
                <Field id={`${id}-repeat`} label={t('cowork_task.when.how_often', 'How often')}>
                    <select id={`${id}-repeat`} className={FIELD} value={draft.repeat} onChange={(e) => set({ repeat: e.target.value as Repeat })}>
                        {REPEATS.map((r) => <option key={r || 'once'} value={r}>{t(REPEAT_WORDS[r][0], REPEAT_WORDS[r][1])}</option>)}
                    </select>
                </Field>
                {draft.repeat !== 'hourly' && <StartDate draft={draft} set={set} id={`${id}-date`} t={t} />}
                {draft.repeat !== 'hourly' && (
                    <Field id={`${id}-time`} label={t('cowork_task.when.at', 'At')}>
                        <CoworkTimeField id={`${id}-time`} value={draft.time} onChange={(time) => set({ time })} onInvalidTime={() => set({ time: '' })} />
                    </Field>
                )}
            </div>
            {zone && <p className={META} data-testid="cowork-task-when-zone">{t('cowork_task.when.zone', 'Times are in {zone}, the time zone of this assignment.', { zone })}</p>}
            {onChosenDays(draft.repeat) && <ScheduleDays days={draft.days} onChange={(days) => set({ days })} />}
        </>
    );
}

interface TargetProps { draft: TaskDraft; set: Set; id: string; itemId: string; onOpenTask: (id: string) => void; t: TranslateFn }

/** The task it starts after, with a way to open that task. */
function AfterTask({ draft, set, id, itemId, onOpenTask, t }: TargetProps) {
    const others = (useOwnCoworks(true).data ?? []).filter((o) => o.id !== itemId);
    const chosen = others.find((o) => o.id === draft.afterId);
    return (
        <Field id={`${id}-after`} label={t('cowork_task.when.after_which', 'After this assignment finishes')} hint={t('cowork_task.when.after_hint', 'It starts once the other assignment ends as Done.')}>
            <select id={`${id}-after`} className={FIELD} value={draft.afterId} onChange={(e) => set({ afterId: e.target.value })}>
                <option value="">{t('cowork_task.when.choose', 'Choose…')}</option>
                {others.map((o) => <option key={o.id} value={o.id}>{o.title || t('cowork_task.head.untitled', 'Untitled assignment')}</option>)}
            </select>
            {chosen && (
                <div><button type="button" className={BTN_LINK} onClick={() => onOpenTask(chosen.id)}>{t('cowork_task.when.open_after', "Open '{title}'", { title: chosen.title || t('cowork_task.head.untitled', 'Untitled assignment') })}</button></div>
            )}
        </Field>
    );
}

/** The other kinds: which task, which table, which folder. */
function Target(props: TargetProps) {
    const { draft, set, id, t } = props;
    const tables = useReadableTables(draft.kind === 'row').data ?? [];
    if (draft.kind === 'after') return <AfterTask {...props} />;
    if (draft.kind === 'row') {
        return (
            <Field id={`${id}-table`} label={t('cowork_task.when.table', 'Table')}>
                <select id={`${id}-table`} className={FIELD} value={draft.tableId} onChange={(e) => set({ tableId: e.target.value })}>
                    <option value="">{t('cowork_task.when.choose', 'Choose…')}</option>
                    {tables.map((tb) => <option key={tb.id} value={tb.id}>{tb.name || tb.id}</option>)}
                </select>
            </Field>
        );
    }
    return (
        <Field id={`${id}-folder`} label={t('cowork_task.when.folder', 'Folder')} hint={t('cowork_task.when.folder_hint', 'A folder in Nextcloud, such as /Invoices')}>
            <input id={`${id}-folder`} type="text" className={FIELD} placeholder="/Invoices" value={draft.folder} onChange={(e) => set({ folder: e.target.value })} />
        </Field>
    );
}

/** A webhook's address, once it was made: copy it now, the token is shown only once. */
function HookAddressCard({ address, onDone, t }: { address: HookAddress; onDone: () => void; t: TranslateFn }) {
    const [copied, setCopied] = useState('');
    const copy = () => {
        const fail = () => setCopied(t('cowork_task.when.copy_failed', 'Select the address to copy it'));
        try { navigator.clipboard.writeText(`${address.url}\nAuthorization: Bearer ${address.token}`).then(() => setCopied(t('cowork_task.when.copied', 'Copied')), fail); } catch { fail(); }
    };
    return (
        <div className={`flex flex-col gap-2.5 ${ENTER}`} data-testid="cowork-task-hook">
            <strong className="font-semibold" role="status">{t('cowork_task.edit.saved', 'Saved')}</strong>
            <span className={LABEL}>{t('cowork_task.when.address', 'Its address')}</span>
            <code className="block break-all rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-[13px]">POST {address.url}<br />Authorization: Bearer {address.token}</code>
            <p className={META}>{t('cowork_task.when.address_hint', 'Copy it now: the token is shown only once. Whoever has it can start the assignment, but cannot read anything.')}</p>
            <div className={ROW_ACTIONS}>
                <button type="button" className={BTN_PRIMARY} onClick={copy}>{t('cowork_task.when.copy', 'Copy address')}</button>
                <button type="button" className={BTN_QUIET} onClick={onDone}>{t('cowork_task.when.done', 'Done')}</button>
                {copied && <span className={META} role="status">{copied}</span>}
            </div>
        </div>
    );
}

/** "In short: every Monday 09:00." */
function shortWhen(draft: TaskDraft, t: TranslateFn, locale: string): string {
    if (draft.kind !== 'schedule') return kindWords(draft.kind, t);
    if (draft.repeat === '') {
        const at = nextRunOf(draft);
        // On another zone than the browser's, the moment is said on the task's own clock, with that zone named.
        const elsewhere = at && otherZone(draft) ? nextRunLine({ nextRunAt: at.toISOString(), timezone: draft.zone }, t, locale) : null;
        return t('cowork_task.when.once_at', 'Once, {when}', { when: elsewhere ?? (at ? momentInSentence(at, t, locale) : '') });
    }
    return cadenceLine({ repeatInterval: draft.repeat, daysOfWeek: onChosenDays(draft.repeat) ? draft.days : null, nextRunAt: nextRunOf(draft)?.toISOString() ?? null, timeOfDay: draft.repeat === 'hourly' ? null : draft.time }, t, locale);
}

function Kind({ draft, set, id, itemId, onOpenTask, t }: TargetProps) {
    const onEvent = draft.kind === 'after' || draft.kind === 'row' || draft.kind === 'file';
    // A new file in a folder watches a Nextcloud folder: offered to someone who uses Nextcloud, and kept for a task
    // that already starts that way.
    const usesNextcloud = useAvailableProviders().uses('nextcloud');
    const [startsOnFile] = useState(draft.kind === 'file');
    const kinds = KINDS.filter(([kind]) => kind !== 'file' || usesNextcloud || startsOnFile);
    return (
        <>
            <div className={FIELD_ROW}>
                <Field id={`${id}-kind`} label={t('cowork_task.when.starts', 'It starts')}>
                    <select id={`${id}-kind`} className={FIELD} value={draft.kind} onChange={(e) => set({ kind: e.target.value as StartChoiceKind })}>
                        {kinds.map(([kind, key, en]) => <option key={kind} value={kind}>{t(key, en)}</option>)}
                    </select>
                </Field>
            </div>
            {draft.kind === 'schedule' && <Schedule draft={draft} set={set} id={id} t={t} />}
            {onEvent && <div className={FIELD_ROW}><Target draft={draft} set={set} id={id} itemId={itemId} onOpenTask={onOpenTask} t={t} /></div>}
            {draft.kind === 'webhook' && <p className={META}>{t('cowork_task.when.webhook_hint', 'Any system that calls its address starts the assignment. The address is made when you save, and shown once.')}</p>}
        </>
    );
}

function ClockHint({ draft, t }: { draft: TaskDraft; t: TranslateFn }) {
    const issue = clockProblem(draft);
    if (issue === 'time') return null; // The field already explains how to enter a valid time.
    if (issue === 'past') return <p role="alert" className={META}>{t('cowork_home_flow.when.past', 'That moment has passed. Choose a later date or time.')}</p>;
    if (issue === 'invalid') return <p role="alert" className={META}>{t('cowork_guide.invalid_time', 'That time does not exist on this date. Choose a different time.')}</p>;
    return <p role="status" className={META}>{issue === 'days'
        ? t('cowork_routines.schedule.days', 'Choose at least one day.')
        : t('cowork_routines.schedule.date', 'Choose a start date.')}</p>;
}

export default function TaskSetWhen({ form, onOpenTask, t }: { form: SettingRowForm; onOpenTask: (id: string) => void; t: TranslateFn }) {
    const { draft, set, submit, address, bar } = useSettingRow('when', form);
    const mailStart = useTaskMailStart(draft);
    const { locale } = useTranslation();
    const id = `cowork-task-when-${form.itemId}`;
    // On the task's own clock (coworkTaskSettingsModel), so that zone is named when it is not the browser's.
    const issue = clockProblem(draft);
    const moment = !issue && draft.kind === 'schedule' ? nextRunOf(draft) : null;
    useRefreshAt(moment?.getTime() ?? null);
    const next = moment ? nextRunLine({ nextRunAt: moment.toISOString(), timezone: draft.zone }, t, locale) : null;
    if (address) return <HookAddressCard address={address} onDone={form.onDone} t={t} />;
    return (
        <form className="flex flex-col gap-3" onSubmit={(e) => { if (mailStart.ready) void submit(e); else e.preventDefault(); }}>
            <Kind draft={draft} set={set} id={id} itemId={form.itemId} onOpenTask={onOpenTask} t={t} />
            {draft.kind === 'email' && <TaskMailStart draft={draft} access={mailStart} onChange={(mail) => set({ mail })} />}
            {issue ? <ClockHint draft={draft} t={t} /> : draft.kind !== 'email' && <p className={META} role="status">{t('cowork_task.when.short', 'In short: {when}.', { when: midSentence(shortWhen(draft, t, locale)) })}</p>}
            {next && <p className={META} data-testid="cowork-task-when-next">{t('cowork_task.when.next_run', 'Next run: {when}', { when: next })}</p>}
            <SaveBar state={{ ...bar, ready: bar.ready && mailStart.ready }} onCancel={form.onDone} t={t} />
        </form>
    );
}
