import { useState } from 'react';
import type { CoworkItem } from '@/api/cowork.types';
import type { ClockProposal } from '@/api/coworkProposals';
import type { useCoworkItemActions } from '@/api/coworkTask';
import type { TranslateFn } from '@/hooks/useTranslation';
import { midSentence } from '../coworkFormat';
import { cadenceLine } from '../coworkSchedule';

function currentClock(item: CoworkItem) {
    return JSON.stringify([item.id, item.triggerKind, item.repeatInterval, item.daysOfWeek, item.timeOfDay, item.timezone, item.nextRunAt]);
}

/**
 * A new time Bee proposed in the conversation, and the person's yes to it. The yes is saved at once, also while a run
 * is going on: the server keeps a time saved during a run (server stores/coworkClock.mts), so that run finishes and
 * the next one starts on the new time, and the person is told so.
 */
export default function useConversationClock(item: CoworkItem, live: boolean, update: ReturnType<typeof useCoworkItemActions>['change'], setReply: (line: string) => void, t: TranslateFn) {
    const [draft, setDraft] = useState<{ before: string; schedule: ClockProposal } | null>(null);
    const cancel = () => setDraft(null);
    const propose = (schedule: ClockProposal) => {
        setDraft({ before: currentClock(item), schedule });
    };
    const confirm = () => {
        if (!draft || update.isPending) return;
        if (currentClock(item) !== draft.before || Date.parse(draft.schedule.nextRunAt) <= Date.now()) {
            cancel();
            setReply(t('cowork_task.orb.refresh_clock', 'The schedule changed. Ask me for the new time again.'));
            return;
        }
        const when = midSentence(cadenceLine(draft.schedule, t));
        update.mutate(draft.schedule, { onSuccess: () => {
            cancel();
            setReply(live
                ? t('cowork_task.talk.clock_saved_live', 'Saved. From now on it runs {when}. The run that is going on now finishes first.', { when })
                : t('cowork_task.talk.clock_saved', 'Saved. From now on it runs {when}.', { when }));
        } });
    };
    return { schedule: draft?.schedule, propose, cancel, confirm, disabled: update.isPending };
}
