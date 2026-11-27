/**
 * "You ask this every Monday. Make this an assignment?": the one offer "it notices what you repeat" makes
 * (server/core/cowork/habits/habitSignals.mts), mounted once next to the app's other global surfaces (AuthedApp.tsx)
 * and woken by the chat stream (hooks/useChatEngine/sse/handlers/cowork.ts). "Make this an assignment" opens "New
 * assignment" at its Review step with the message as its description (./makeAssignment.ts); nothing is created until
 * the person turns it on there. It never shows twice for one turn. It sits top right, under the header, where it never
 * covers the chat's composer at the bottom.
 */
import { useEffect, useState } from 'react';
import { Repeat } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { ASSIGNMENT_OFFER_EVENT, makeAssignment } from './makeAssignment';

const DAYS: Array<[string, string]> = [
    ['cowork_habits.day.0', 'Sunday'], ['cowork_habits.day.1', 'Monday'], ['cowork_habits.day.2', 'Tuesday'], ['cowork_habits.day.3', 'Wednesday'],
    ['cowork_habits.day.4', 'Thursday'], ['cowork_habits.day.5', 'Friday'], ['cowork_habits.day.6', 'Saturday'],
];

/** A weekday: Cowork noticed it is asked every week on that day; null: the message itself says it recurs. */
interface Offer { weekday: number | null; brief: string }

export default function CoworkHabitChip() {
    const { t } = useTranslation();
    const [offer, setOffer] = useState<Offer | null>(null);
    useEffect(() => {
        const hear = (e: Event) => {
            const detail = (e as CustomEvent<Offer>).detail;
            if (detail && typeof detail.brief === 'string' && typeof detail.weekday === 'number') setOffer(detail);
        };
        const recurring = (e: Event) => {
            const detail = (e as CustomEvent<{ brief?: unknown }>).detail;
            if (detail && typeof detail.brief === 'string' && detail.brief.trim()) setOffer({ brief: detail.brief, weekday: null });
        };
        window.addEventListener('beeflow:cowork_suggestion', hear);
        window.addEventListener(ASSIGNMENT_OFFER_EVENT, recurring);
        return () => {
            window.removeEventListener('beeflow:cowork_suggestion', hear);
            window.removeEventListener(ASSIGNMENT_OFFER_EVENT, recurring);
        };
    }, []);
    if (!offer) return null;
    const day = offer.weekday === null ? null : DAYS[offer.weekday] ?? DAYS[1];
    return (
        <div role="status" className="fixed top-16 right-4 left-4 sm:left-auto sm:max-w-sm z-40 rounded-xl border px-4 py-3 shadow-lg bg-[var(--bg-primary)] [border-color:var(--border-default)] flex flex-col gap-2" data-testid="cowork-habit-chip">
            <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-primary)]">
                <Repeat aria-hidden="true" className="w-4 h-4" />
                {day
                    ? t('assignments.offer.weekly', 'You ask this every {day}. Make this an assignment?', { day: t(day[0], day[1]) })
                    : t('assignments.offer.recurring', 'This comes back regularly. Make this an assignment?')}
            </span>
            <div className="flex gap-2">
                <button type="button" className="min-h-[44px] px-4 py-2 rounded-full text-[13px] font-medium bg-[var(--button-primary-bg)] text-[var(--button-primary-fg)]" onClick={() => { setOffer(null); makeAssignment(offer.brief, offer.weekday); }}>
                    {t('assignments.offer.make', 'Make this an assignment')}
                </button>
                <button type="button" className="min-h-[44px] px-4 py-2 rounded-full text-[13px] font-medium text-[var(--text-secondary)]" onClick={() => setOffer(null)}>
                    {t('cowork_panels.chip.not_now', 'Not now')}
                </button>
            </div>
        </div>
    );
}
