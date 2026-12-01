import type { TranslateFn } from '@/hooks/useTranslation';
import type { ActivityTone } from './coworkOrbFrame';
import type { OrbWork } from './CoworkOrbSources';

/** One moment of the tour: what Bee says, what the orb does, and what is shown under the line. */
export interface IntroBeat {
    id: string;
    line: string;
    action: NonNullable<OrbWork['action']>;
    tone: ActivityTone;
    /** The step of the plan that is in progress. The step rail shows only while there is one. */
    step?: string;
    /** What you say to Bee, as a chat bubble. */
    said?: string;
    /** What Bee shows you, as a card (Markdown). */
    sample?: string;
}

/** The tour in three moments, Bee introducing herself: you say what you need, she builds and tests it, you approve. */
export function coworkIntroStory(t: TranslateFn): IntroBeat[] {
    return [
        { id: 'hello', action: 'rest', tone: 'rest', line: t("cowork_home.tour.meet", "Hi, I’m Bee. Tell me what you need, in your own words."), said: t("cowork_home.tour.request_said", "Make me a weekly digest of our meetings.") },
        { id: 'build', action: 'testing', tone: 'executing', step: 'check', line: t("cowork_home.tour.build", "I turn it into steps and test them before anything goes live.") },
        { id: 'approve', action: 'saving', tone: 'rest', step: 'result', line: t("cowork_home.tour.approve", "Done. Approve it once and I’ll run it every Monday."), sample: t("cowork_home.story.approve_sample", "### Alex\n\nShare the pilot checklist · **Friday**\n\n**Ready for your approval** · Mondays at 09:00") },
    ];
}
