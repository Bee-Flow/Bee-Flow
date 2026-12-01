import { useState } from 'react';
import type { CoworkPayload } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import CoworkActivity from './CoworkActivity';
import { schedulePartOf, WEEK_DAYS, withTime, type SchedulePart } from './coworkConfirmModel';
import { advanceByRepeat, COWORK_REPEAT_OPTIONS, resolveWhen, toDateInput } from './coworkSchedule';
import { BUTTON_PRIMARY, FIELD, LINK_INLINE, META } from './coworkUi';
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
    const daysOfWeek = payload.daysOfWeek?.length ? payload.daysOfWeek : day ? [day] : undefined;
    if (weekly(repeat) && !daysOfWeek?.length) return null;
    return schedulePartOf(withTime({ ...payload, repeatInterval, daysOfWeek }, time, now));
}

function useScheduleInput({ payload, knownTime, firstDate, once }: Props) {
    const cadence = payload.repeatInterval || (payload.daysOfWeek?.length ? 'weekly' : once ? 'once' : '');
    const [repeat, setRepeat] = useState(cadence);
    const [day, setDay] = useState('');
    const [time, setTime] = useState(knownTime || payload.timeOfDay || '');
    const [date, setDate] = useState(firstDate || '');
    const needsWeekday = weekly(repeat) && !payload.daysOfWeek?.length;
    // 'pick': Repeat is chosen, how often not yet.
    const answer = () => chosenSchedule(payload, repeat === 'pick' ? '' : repeat, day, date, time);
    const timeOnly = !!cadence && !needsWeekday && (!dated(repeat) || !!firstDate);
    return { cadence, repeat, setRepeat, needsWeekday, day, setDay, date, setDate, time, setTime, timeOnly, answer };
}

function mailGapWords(gap: NonNullable<Props['mailGap']>, t: TranslateFn): string {
    return gap === 'no_mail_app'
        ? t('cowork_clarity.mail_gap_no_app', 'To start on each new e-mail, connect your mailbox first in Settings, Connections. For now, choose when it runs.')
        : t('cowork_clarity.mail_gap_no_runner', 'Starting on each new e-mail needs fixed steps or one of your agents, and neither is available to you. Choose when it runs instead.');
}

/** Nothing was said about when: now, later, or again and again (and then how often). */
function MomentChoice({ repeat, setRepeat, t }: { repeat: string; setRepeat: (repeat: string) => void; t: TranslateFn }) {
    return <>
        <SegmentedControl<Moment> label={t('cowork_clarity.moment', 'When')} value={momentOf(repeat) as Moment} className="justify-self-start"
            onChange={moment => setRepeat(moment === 'now' ? 'now' : moment === 'later' ? 'once' : 'pick')}
            options={[
                { id: 'now', label: t('cowork_clarity.moment_now', 'Now') },
                { id: 'later', label: t('cowork_clarity.moment_later', 'Later') },
                { id: 'repeat', label: t('cowork_clarity.moment_repeat', 'Repeat') },
            ]} />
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

export default function CoworkScheduleQuestion(props: Props) {
    const { knownTime, firstDate, submitLabel, mailGap, sentence, onAnswer, onCancel } = props;
    const { t, locale } = useTranslation();
    const { cadence, repeat, setRepeat, needsWeekday, day, setDay, date, setDate, time, setTime, timeOnly, answer } = useScheduleInput(props);
    const timeLabel = t('cowork_home.confirm.what_time', 'At what time?');
    const question = timeOnly ? timeLabel : t('cowork.when.sheet_title', 'When should this run?');
    return <CoworkActivity message={question} tone="rest" work={{ action: 'ask' }} testId="cowork-confirm">
        <form className="grid max-w-full gap-3 text-left" onSubmit={event => {
            event.preventDefault();
            const schedule = answer();
            if (schedule) onAnswer(schedule);
        }}>
            {sentence?.trim() && <p className={META} data-testid="cowork-you-asked">{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence: sentence.trim() })}</p>}
            {mailGap && <p className={META} role="note" data-testid="cowork-mail-gap">{mailGapWords(mailGap, t)}</p>}
            {!cadence && <MomentChoice repeat={repeat} setRepeat={setRepeat} t={t} />}
            {needsWeekday && <label className="grid gap-1">{t('cowork_home.confirm.which_day', 'Which day?')}
                <select required className={FIELD} value={day} onChange={event => setDay(event.target.value)}>
                    <option value="" disabled>—</option>
                    {WEEK_DAYS.map((value, i) => <option key={value} value={value}>{new Date(2024, 0, 8 + i, 12).toLocaleDateString(locale, { weekday: 'long' })}</option>)}
                </select>
            </label>}
            {dated(repeat) && !firstDate && <label className="grid gap-1">{t('cowork.when.date_aria', 'Date')}
                <input required className={FIELD} type="date" min={toDateInput(new Date())} value={date} onChange={event => setDate(event.target.value)} />
            </label>}
            {asksTime(repeat, knownTime) && <label className="grid gap-1"><span className={timeOnly ? 'sr-only' : undefined}>{timeLabel}</span>
                <input required className={FIELD} type="time" value={time} onChange={event => setTime(event.target.value)} />
            </label>}
            <div className="flex justify-center gap-3">
                <button type="button" className={LINK_INLINE} onClick={onCancel}>{t('cowork_home.confirm.cancel', 'Cancel')}</button>
                <button className={BUTTON_PRIMARY} disabled={!answer()}>{submitLabel}</button>
            </div>
        </form>
    </CoworkActivity>;
}
