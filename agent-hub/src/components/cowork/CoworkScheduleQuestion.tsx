/**
 * When a new assignment runs, asked or changed: `useScheduleInput` (the answer so far, and what is still missing from
 * it) and `ScheduleFields` (now, later or repeat, and then the day and the time). On its own it is the question of
 * ./CoworkConfirmCard.tsx; the readback (./CoworkReadback.tsx) shows the same fields in its When row.
 */
import { useId, useState } from 'react';
import type { CoworkPayload } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import CoworkActivity from './CoworkActivity';
import ScheduleDays from './ScheduleDays';
import { useRefreshAt } from './useStartGuard';
import { timeOf, type SchedulePart } from './coworkConfirmModel';
import { advanceByRepeat, COWORK_REPEAT_OPTIONS, nextOccurrence, resolveWhen, toDateInput, toTimeInput, WEEK_DAYS, WORK_DAYS } from './coworkSchedule';
import CoworkTimeField from './CoworkTimeField';
import { ALERT, BUTTON_PRIMARY, FIELD, LINK_INLINE, META } from './coworkUi';
import { SegmentedControl } from '@/ui/SegmentedControl';

interface Props {
    payload: CoworkPayload;
    knownTime?: string;
    firstDate?: string;
    fromDate?: string;
    once: boolean;
    submitLabel: string;
    /** The sentence asked for a start on each new e-mail, which cannot be offered: why. */
    mailGap?: 'no_mail_app' | 'no_runner';
    /** What the owner typed, so the question says which task it is about. */
    sentence?: string;
    onAnswer: (schedule: SchedulePart) => void;
    onCancel: () => void;
}

const weekly = (repeat: string) => repeat === 'weekly' || repeat === 'biweekly';
/** The first choice when nothing was said about when: now, once at a later moment, or again and again. */
type Moment = 'now' | 'later' | 'repeat';
const momentOf = (repeat: string): Moment | '' => (repeat === 'now' ? 'now' : repeat === 'once' ? 'later' : repeat ? 'repeat' : '');
const dated = (repeat: string) => ['once', 'monthly', 'quarterly', 'yearly'].includes(repeat);
const canStartLater = (repeat: string) => weekly(repeat) || repeat === 'daily' || repeat === 'weekdays';

const SOON: ReadonlySet<string> = new Set(['now', 'hourly']);

/** Now, or every hour from now: nothing else to ask. */
function startingSoon(repeat: 'now' | 'hourly', now: Date): SchedulePart {
    return repeat === 'now'
        ? { repeatInterval: null, nextRunAt: now.toISOString(), startNow: true }
        : { repeatInterval: repeat, nextRunAt: advanceByRepeat(now, repeat)!.toISOString() };
}

export type ScheduleGap = 'moment' | 'how_often' | 'day' | 'date' | 'time' | 'past' | 'invalid';
interface Choice { repeat: string; days: string[]; date: string; time: string; datedRepeat: boolean }

/** A specific start and a repeat on selected days have different date rules. For a fortnight,
 * the first matching day on or after the selected date sets the first active week. */
function firstMoment({ repeat, days, date, time }: Choice, now: Date) {
    if (dated(repeat)) return resolveWhen('custom', { date, time });
    const allowed = weekly(repeat) ? days : repeat === 'weekdays' ? WORK_DAYS : null;
    return nextOccurrence(time, allowed, { now, fromDate: date || undefined });
}

function missingField({ repeat, days, date, time, datedRepeat }: Choice, now: Date): ScheduleGap | null {
    if (weekly(repeat) && !days.length) return 'day';
    if ((dated(repeat) || datedRepeat) && !date) return 'date';
    if (date && date < toDateInput(now)) return 'past';
    return time ? null : 'time';
}

function chosenSchedule(choice: Choice, now = new Date()): SchedulePart | ScheduleGap {
    const { repeat, days, date, time } = choice;
    if (!repeat) return 'moment';
    if (repeat === 'pick') return 'how_often';
    if (SOON.has(repeat)) return startingSoon(repeat as 'now' | 'hourly', now);
    const gap = missingField(choice, now);
    if (gap) return gap;
    const first = firstMoment(choice, now);
    if (!first || toTimeInput(first) !== time || (dated(repeat) && toDateInput(first) !== date)) return 'invalid';
    if (first <= now) return 'past';
    return {
        repeatInterval: repeat === 'once' ? null : repeat, nextRunAt: first.toISOString(),
        ...(weekly(repeat) ? { daysOfWeek: days } : {}), ...(repeat === 'once' ? {} : { timeOfDay: time }),
    };
}

type ScheduleInput = Pick<Props, 'payload' | 'knownTime' | 'firstDate' | 'fromDate' | 'once'> & {
    /** It has a moment already, and the owner changes it: everything can be chosen again, starting from what it is. */
    change?: boolean;
};

/** The repeat the sentence named, as the fields know it; '' when it named none. */
const namedRepeat = ({ payload, once }: ScheduleInput): string => payload.repeatInterval || (payload.daysOfWeek?.length ? 'weekly' : once ? 'once' : '');

function initialDate(input: ScheduleInput, repeat: string) {
    const first = new Date(input.payload.nextRunAt);
    const hasDate = input.change && !input.payload.startNow && Number.isFinite(first.getTime());
    if (!hasDate) return input.firstDate || input.fromDate || '';
    if (dated(repeat) || repeat === 'biweekly' || input.fromDate) return toDateInput(first);
    // Keep a manually deferred series, but let an ordinary time edit pick the next matching day.
    const days = repeat === 'weekdays' ? WORK_DAYS : input.payload.daysOfWeek;
    const usual = nextOccurrence(timeOf(input.payload), days);
    return usual && toDateInput(first) > toDateInput(usual) ? toDateInput(first) : '';
}

function initialChoice(input: ScheduleInput) {
    const { payload, change } = input;
    const named = namedRepeat(input);
    const repeat = change && !named ? (payload.startNow ? 'now' : 'once') : named;
    const time = change ? (payload.startNow ? '' : timeOf(payload)) : input.knownTime || payload.timeOfDay || '';
    const days = WEEK_DAYS.filter(day => payload.daysOfWeek?.includes(day));
    const date = initialDate(input, repeat);
    return { cadence: change ? '' : named, repeat, days, time, date };
}

export function useScheduleInput(props: ScheduleInput) {
    const [start] = useState(() => initialChoice(props));
    const { cadence } = start;
    const [repeat, setRepeat] = useState(start.repeat);
    const [days, setDays] = useState<string[]>(start.days);
    const [time, setTime] = useState(start.time);
    // Switching the frequency must not carry a fortnight's anchor into a daily schedule.
    const [dates, setDates] = useState(() => ({ [start.repeat]: start.date }));
    const date = dates[repeat] || '';
    const setDate = (value: string) => setDates(current => ({ ...current, [repeat]: value }));
    const needsWeekday = weekly(repeat) && (props.change || !start.days.length);
    const datedRepeat = !!props.fromDate && start.repeat === repeat && canStartLater(repeat);
    const choice = { repeat, days, date, time, datedRepeat };
    const result = chosenSchedule(choice);
    const gap = typeof result === 'string' ? result : null;
    useRefreshAt(typeof result === 'string' || SOON.has(repeat) ? null : Date.parse(result.nextRunAt));
    // Re-evaluate the clock on submit even when the form was left open for a while.
    const answer = () => {
        const current = chosenSchedule(choice);
        return typeof current === 'string' ? null : current;
    };
    const timeOnly = !!cadence && !needsWeekday && !datedRepeat && (!dated(repeat) || !!props.firstDate);
    const showFrom = canStartLater(repeat) && !timeOnly;
    return { cadence, repeat, setRepeat, needsWeekday, days, setDays, date, setDate, datedRepeat, showFrom, time, setTime, timeOnly, answer, gap };
}

export function mailGapWords(gap: NonNullable<Props['mailGap']>, t: TranslateFn): string {
    return gap === 'no_mail_app'
        ? t('cowork_clarity.mail_gap_no_app', 'To start on each new e-mail, connect your mailbox first in Settings, Connections. For now, choose when it runs.')
        : t('cowork_clarity.mail_gap_no_runner', 'Starting on each new e-mail needs fixed steps or one of your agents, and neither is available to you. Choose when it runs instead.');
}

/** Nothing was said about when: now, later, or again and again (and then how often). */
function MomentChoice({ repeat, setRepeat, t }: { repeat: string; setRepeat: (repeat: string) => void; t: TranslateFn }) {
    return <>
        <div className="basis-full"><SegmentedControl<Moment> label={t('cowork_clarity.moment', 'When')} value={momentOf(repeat) as Moment}
            onChange={moment => setRepeat(moment === 'now' ? 'now' : moment === 'later' ? 'once' : 'pick')}
            options={[
                { id: 'now', label: t('cowork_clarity.moment_now', 'Now') },
                { id: 'later', label: t('cowork_clarity.moment_later', 'Later') },
                { id: 'repeat', label: t('cowork_clarity.moment_repeat', 'Repeat') },
            ]} /></div>
        {momentOf(repeat) === 'repeat' && <label className="grid gap-1">{t('cowork_task.when.how_often', 'How often')}
            <select required className={FIELD} value={repeat === 'pick' ? '' : repeat} onChange={event => setRepeat(event.target.value)}>
                <option value="" disabled>—</option>
                {COWORK_REPEAT_OPTIONS.filter(option => option.value).map(option => <option key={option.value} value={option.value}>{t(option.labelKey, option.label)}</option>)}
            </select>
        </label>}
    </>;
}

/** The time asks for itself unless it is known, or the start needs no time (now, every hour). */
const asksTime = (repeat: string, knownTime?: string) => !!repeat && !['hourly', 'now', 'pick'].includes(repeat) && !knownTime;

/** The moment chosen has passed: said, with what to do, next to the fields. */
function PastMoment({ gap, t }: { gap: ScheduleGap | null; t: TranslateFn }) {
    if (gap === 'invalid') return <p role="alert" className={`basis-full ${ALERT}`}>{t('cowork_guide.invalid_time', 'That time does not exist on this date. Choose a different time.')}</p>;
    if (gap !== 'past') return null;
    return <p role="alert" className={`basis-full ${ALERT}`}>{t('cowork_home_flow.when.past', 'That moment has passed. Choose a later date or time.')}</p>;
}

export function ScheduleFields({ input, knownTime, firstDate }: { input: ReturnType<typeof useScheduleInput>; knownTime?: string; firstDate?: string }) {
    const { t } = useTranslation();
    const { cadence, repeat, setRepeat, needsWeekday, days, setDays, date, setDate, time, setTime, timeOnly, gap } = input;
    const timeId = useId();
    const correct = gap === 'past' || gap === 'invalid';
    return <>
        {!cadence && <MomentChoice repeat={repeat} setRepeat={setRepeat} t={t} />}
        {needsWeekday && <ScheduleDays days={days} onChange={setDays} />}
        {input.showFrom && <label className="grid gap-1">{input.datedRepeat ? t('cowork_routines.schedule.from', 'From date')
            : t('cowork_routines.schedule.optional_start', 'From date (optional)')}
            <input required={input.datedRepeat} className={FIELD} type="date" min={toDateInput(new Date())} value={date} onChange={event => setDate(event.target.value)} />
        </label>}
        {dated(repeat) && (!firstDate || correct || date !== firstDate) && <label className="grid gap-1">{t('cowork.when.date_aria', 'Date')}
            <input required className={FIELD} type="date" min={toDateInput(new Date())} value={date} onChange={event => setDate(event.target.value)} />
        </label>}
        {asksTime(repeat, correct || (knownTime && knownTime !== time) ? undefined : knownTime) && <div className="grid gap-1">
            <label htmlFor={timeId} className={timeOnly ? 'sr-only' : undefined}>{t('cowork_home.confirm.what_time', 'At what time?')}</label>
            <CoworkTimeField id={timeId} value={time} onChange={setTime} onInvalidTime={() => setTime('')} />
        </div>}
        <PastMoment gap={gap} t={t} />
    </>;
}

export default function CoworkScheduleQuestion(props: Props) {
    const { knownTime, firstDate, submitLabel, mailGap, sentence, onAnswer, onCancel } = props;
    const { t } = useTranslation();
    const input = useScheduleInput(props);
    const { timeOnly, answer } = input;
    const question = timeOnly ? t('cowork_home.confirm.what_time', 'At what time?') : t('cowork.when.sheet_title', 'When should this run?');
    return <CoworkActivity message={question} tone="rest" work={{ action: 'ask' }} testId="cowork-confirm">
        <form className="grid max-w-full gap-3 text-left" onSubmit={event => {
            event.preventDefault();
            const schedule = answer();
            if (schedule) onAnswer(schedule);
        }}>
            {sentence?.trim() && <p className={META} data-testid="cowork-you-asked">{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence: sentence.trim() })}</p>}
            {mailGap && <p className={META} role="note" data-testid="cowork-mail-gap">{mailGapWords(mailGap, t)}</p>}
            <ScheduleFields input={input} knownTime={knownTime} firstDate={firstDate} />
            <div className="flex justify-center gap-3">
                <button type="button" className={LINK_INLINE} onClick={onCancel}>{t('cowork_home.confirm.cancel', 'Cancel')}</button>
                <button className={BUTTON_PRIMARY} disabled={!answer()}>{submitLabel}</button>
            </div>
        </form>
    </CoworkActivity>;
}
