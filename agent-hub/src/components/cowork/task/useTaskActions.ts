/**
 * What an owner does with an assignment from any place of its page (its header, under the orb, in the advanced view),
 * one way for all of them: run it now, pause or resume it, stop what is on the go. Each is said back by Bee.
 *
 * A run that only tells its owner starts at once; one that changes something or sends to somebody else is asked about
 * first (./CoworkOperationReview.tsx).
 */
import { useLayoutEffect, useRef } from 'react';
import { refusalCode } from '@/api/coworkState';
import { useCoworkItemActions } from '@/api/coworkTask';
import type { CoworkItem } from '@/api/cowork.types';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { runReaches, switchedWords } from './actionWords';
import { runFailed, runLine } from './coworkTaskModel';
import { hasOutput } from './taskMoment';
import { useOnce } from './useOnce';
import type { Facts } from './useTaskFacts';
import type { Nav } from './useTaskNavigation';

const STOPPED = {
    making: ['cowork_task.talk.stopped_making', 'Stopped. The steps are as they were.'],
    test: ['cowork_task.talk.stopped_test', 'Stopped the test. Nothing was changed or sent.'],
    run: ['cowork_task.talk.stopped_run', 'Stopped. What the run had already done stays done.'],
} as const;

/**
 * A run its owner started on this page (by hand, or by approving one that was due) is told as it ends, and the result
 * they waited for opens, unless they went on to something else.
 */
function useRunEnd(facts: Facts, nav: Nav, withBee: boolean, say: (line: string) => void) {
    const { t } = useTranslation();
    const before = useRef<{ id: string | null } | null>(null);
    const { live, latest, firstRun } = facts;
    useLayoutEffect(() => {
        if (firstRun) before.current ??= { id: latest?.id ?? null };
        const from = before.current;
        if (!from || live || !latest || latest.id === from.id) return;
        before.current = null;
        if (latest.status === 'stopped') return;
        if (runFailed(latest)) return say(t('cowork_task.talk.run_failed', 'It did not work: {why}', { why: runLine(latest, t) }));
        say(hasOutput(latest) ? t('cowork_task.talk.run_done', 'Done. Your result is ready.') : runLine(latest, t));
        if (withBee && hasOutput(latest) && nav.tab === 'overview') nav.setView((view) => (view === 'overview' ? 'result' : view));
    }, [live, latest, firstRun, withBee, nav, say, t]);
    return { begin: () => { before.current = { id: latest?.id ?? null }; }, giveUp: () => { before.current = null; } };
}

export function useTaskActions({ item, facts, nav, withBee, say }: { item: CoworkItem; facts: Facts; nav: Nav; withBee: boolean; say: (line: string) => void }) {
    const { t, locale } = useTranslation();
    const { runNow, change, stop } = useCoworkItemActions(item.id);
    const once = useOnce();
    const runEnd = useRunEnd(facts, nav, withBee, say);
    const refused = (error: unknown) => say(messageOf(error, t('cowork_task.failed', 'That did not work. Try again.')));
    /** Start a run now, without a question. */
    const start = () => once(async () => {
        runEnd.begin();
        try {
            await runNow.mutateAsync();
            say(t('cowork_task.talk.running', 'It is running. The result appears here when it is done.'));
        } catch (error) { runEnd.giveUp(); refused(error); }
    });
    const run = () => { if (runReaches(item, facts.plan)) nav.setView('run'); else start(); };
    const setActive = (isActive: boolean) => once(async () => {
        try {
            await change.mutateAsync({ isActive });
            say(switchedWords(isActive, item, t, locale));
        } catch (error) {
            refused(error);
            // Its one moment passed while it was paused: a new one is chosen first.
            if (refusalCode(error) === 'cowork_time_passed') nav.openSetting('when');
        }
    });
    const stopNow = () => once(async () => {
        try {
            const { what } = await stop.mutateAsync();
            const [key, en] = STOPPED[what ?? 'run'];
            say(t(key, en));
        } catch (error) { refused(error); }
    });
    return { run, start, pause: () => setActive(false), resume: () => setActive(true), stop: stopNow, stopping: stop.isPending, busy: runNow.isPending || change.isPending };
}

export type TaskActions = ReturnType<typeof useTaskActions>;
