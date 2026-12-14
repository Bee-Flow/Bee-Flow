import { CalendarClock, Mail } from 'lucide-react';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import { useTranslation } from '@/hooks/useTranslation';
import { dayWords, isClockPayload } from '../coworkConfirmModel';
import { mailProviderLabel } from '../mailTrigger';
import FirstRun from '../FirstRun';

/** Repeat the chosen trigger beside the final action, including the clock used for this assignment. */
export default function StartSummary({ payload, expired }: { payload: CoworkPayload | CoworkTriggerPayload; expired: boolean }) {
    const { t, locale } = useTranslation();
    const Icon = isClockPayload(payload) ? CalendarClock : Mail;
    return <div className="cowork-start-summary">
        <Icon size={18} aria-hidden="true" />
        <div>
            <strong className="block font-semibold">{payload.title}</strong>
            <span>{dayWords(payload, t, undefined, locale)}{!isClockPayload(payload) && ' · ' + mailProviderLabel(payload.trigger.provider, t)}</span>
            {isClockPayload(payload) && !expired && <FirstRun schedule={payload} includeOnce />}
        </div>
    </div>;
}
