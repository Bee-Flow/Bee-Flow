/**
 * When a new assignment runs, asked or changed: `useScheduleInput` (the answer so far, and what is still missing from
 * it) and `ScheduleFields` (now, later or repeat, and then the day and the time). On its own it is the question of
 * ./CoworkConfirmCard.tsx; the readback (./CoworkReadback.tsx) shows the same fields in its When row.
 */
import { useId, useState } from 'react';
import type { CoworkPayload } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import CoworkActivity from './CoworkActivity';
import { schedulePartOf, timeOf, WEEK_DAYS, withTime, type SchedulePart } from './coworkConfirmModel';
import { advanceByRepeat, COWORK_REPEAT_OPTIONS, resolveWhen, toDateInput, toTimeInput } from './coworkSchedule';
import CoworkTimeField from './CoworkTimeField';
import { ALERT, BUTTON_PRIMARY, FIELD, LINK_INLINE, META } from './coworkUi';
import { SegmentedControl } from '@/ui/SegmentedControl';

interface Props {
    payload: CoworkPayload;
    knownTime?: string;
    firstDate?: string;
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

const SOON: ReadonlySet<string> = new Set(['now', 'hourly']);

/** Now, or every hour from now: nothing else to ask. */
function startingSoon(repeat: 'now' | 'hourly', now: Date): SchedulePart {
    return repeat === 'now'
        ? { repeatInterval: null, nextRunAt: now.toISOString(), startNow: true }
        : { repeatInterval: repeat, nextRunAt: advanceByRepeat(now, repeat)!.toISOString() };
}

function chosenSchedule(payload: CoworkPayload, repeat: string, day: string, date: string, time: string): SchedulePart | null {
    const repeatInterval = repeat === 'once' ? null : repeat;
    const now = new Date();
    if (!repeat) return null;
    if (SOON.has(repeat)) return startingSoon(repeat as 'now' | 'hourly', now);
    if (!time) return null;
    if (dated(repeat)) {
        const first = resolveWhen('custom', { date, time, now });
        if (!first || first <= now) return null;
        return { repeatInterval, nextRunAt: first.toISOString(), ...(repeatInterval ? { timeOfDay: time } : {}) };
    }
    const daysOfWeek = day ? [day] : payload.daysOfWeek;
    if (weekly(repeat) && !daysOfWeek?.length) return null;
    return schedulePartOf(withTime({ ...payload, repeatInterval, daysOfWeek }, time, now));
}

/** What is still missing from the answer; 'past': the moment chosen has passed. Null when it is complete. */
export type ScheduleGap = 'moment' | 'how_often' | 'day' | 'date' | 'time' | 'past' | 'invalid' | null;

function gapOf(repeat: string, needsWeekday: boolean, day: string, date: string, time: string): ScheduleGap {
    if (!repeat) return 'moment';
    if (repeat === 'pick') return 'how_often';
    if (SOON.has(repeat)) return null;
    if (needsWeekday && !day) return 'day';
    if (dated(repeat) && !date) return 'date';
    if (!time) return 'time';
    if (!dated(repeat)) return null;
    const first = resolveWhen('custom', { date, time });
    if (!first || toDateInput(first) !== date || toTimeInput(first) !== time) return 'invalid';
    return first <= new Date() ? 'past' : null;
}

type ScheduleInput = Pick<Props, 'payload' | 'knownTime' | 'firstDate' | 'once'> & {
    /** It has a moment already, and the owner changes it: everything can be chosen again, starting from what it is. */
    change?: boolean;
};

/** The repeat the sentence named, as the fields know it; '' when it named none. */
const namedRepeat = ({ payload, once }: ScheduleInput): string => payload.repeatInterval || (payload.daysOfWeek?.length ? 'weekly' : once ? 'once' : '');

/** What the fields start with when the moment is asked: what the sentence said of it. */
function askedStart(input: ScheduleInput) {
    const named = namedRepeat(input);
    return { cadence: named, repeat: named, day: '', time: input.knownTime || input.payload.timeOfDay || '', date: input.firstDate || '' };
}

/** What they start with when it is changed: the moment it has now. */
function changeStart(input: ScheduleInput) {
    const { payload } = input;
    const named = namedRepeat(input);
    if (payload.startNow && !named) return { cadence: '', repeat: 'now', day: '', time: '', date: '' };
    const repeat = named || 'once';
    const first = payload.startNow ? '' : toDateInput(new Date(payload.nextRunAt));
    return { cadence: '', repeat, day: payload.daysOfWeek?.[0] ?? '', time: payload.startNow ? '' : timeOf(payload), date: dated(repeat) ? first : '' };
}

export function useScheduleInput(props: ScheduleInput) {
    const [start] = useState(() => (props.change ? changeStart(props) : askedStart(props)));
    const { cadence } = start;
    const [repeat, setRepeat] = useState(start.repeat);
    const [day, setDay] = useState(start.day);
    const [time, setTime] = useState(start.time);
    const [date, setDate] = useState(start.date);
    // Several days can only be kept as they are: the day field holds one.
    const keepsDays = weekly(repeat) && (!props.change || (props.payload.daysOfWeek?.length ?? 0) > 1);
    const payload = keepsDays ? props.payload : { ...props.payload, daysOfWeek: undefined };
    const needsWeekday = weekly(repeat) && !payload.daysOfWeek?.length;
    // 'pick': Repeat is chosen, how often not yet.
    const answer = () => gap ? null : chosenSchedule(payload, repeat, needsWeekday ? day : '', date, time);
    const timeOnly = !!cadence && !needsWeekday && (!dated(repeat) || !!props.firstDate);
    const gap = gapOf(repeat, needsWeekday, day, date, time);
    return { cadence, repeat, setRepeat, needsWeekday, day, setDay, date, setDate, time, setTime, timeOnly, answer, gap };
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
function PastMoment({ gap, t }: { gap: ScheduleGap; t: TranslateFn }) {
    if (gap === 'invalid') return <p role="alert" className={`basis-full ${ALERT}`}>{t('cowork_guide.invalid_time', 'That time does not exist on this date. Choose a different time.')}</p>;
    if (gap !== 'past') return null;
    return <p role="alert" className={`basis-full ${ALERT}`}>{t('cowork_home_flow.when.past', 'That moment has passed. Choose a later date or time.')}</p>;
}

export function ScheduleFields({ input, knownTime, firstDate }: { input: ReturnType<typeof useScheduleInput>; knownTime?: string; firstDate?: string }) {
    const { t, locale } = useTranslation();
    const { cadence, repeat, setRepeat, needsWeekday, day, setDay, date, setDate, time, setTime, timeOnly, gap } = input;
    const timeId = useId();
    const correct = gap === 'past' || gap === 'invalid';
    return <>
        {!cadence && <MomentChoice repeat={repeat} setRepeat={setRepeat} t={t} />}
        {needsWeekday && <label className="grid gap-1">{t('cowork_home.confirm.which_day', 'Which day?')}
            <select required className={FIELD} value={day} onChange={event => setDay(event.target.value)}>
                <option value="" disabled>—</option>
                {WEEK_DAYS.map((value, i) => <option key={value} value={value}>{new Date(2024, 0, 8 + i, 12).toLocaleDateString(locale, { weekday: 'long' })}</option>)}
            </select>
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
