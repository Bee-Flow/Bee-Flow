/**
 * What an owner does with an assignment from any place of its page (its header, under the orb, in the advanced view),
 * one way for all of them: run it now, pause or resume it, stop what is on the go. Each is said back by Bee.
 *
 * A run that only tells its owner starts at once; one that changes something or sends to somebody else is asked about
 * first (./CoworkOperationReview.tsx).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { refusalCode } from '@/api/coworkState';
import { useCoworkItemActions } from '@/api/coworkTask';
import type { CoworkItem, CoworkRun } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { runReaches, switchedWords } from './actionWords';
import { switchRefusal } from '../coworkTaskStatus';
import { clearStopping, markStopping } from '../stopping';
import { runFailed, runLine, runStatus } from './coworkTaskModel';
import { asksWords, hasOutput } from './taskMoment';
import { useOnce } from './useOnce';
import type { Facts } from './useTaskFacts';
import type { Nav } from './useTaskNavigation';
import type { TaskConversation } from './useTaskConversation';

const STOPPED = {
    making: ['cowork_task.talk.stopped_making', 'Stopped. The steps are as they were.'],
    first_making: ['cowork_task.talk.stopped_first_making', 'Stopped. There are no steps yet.'],
    test: ['cowork_task.talk.stopped_test', 'Stopped the test. Nothing was changed or sent.'],
    run: ['cowork_task.talk.stopped_run', 'Stopped. What the run had already done stays done.'],
} as const;

/** One its owner stopped is told where they stopped it. */
const STOPPED_RUN: Told = { line: '', view: null };

type Told = { line: string; view: 'result' | 'review' | null };

/** How a run that is over is told, and what opens with it; null while it is not known yet what it waits for. */
function endOf(run: CoworkRun, { cards }: Pick<Facts, 'cards'>, t: TranslateFn): Told | null {
    if (runFailed(run)) return { line: t('cowork_task.talk.run_failed', 'It did not work: {why}', { why: runLine(run, t) }), view: run.planId ? 'result' : null };
    if (runStatus(run) === 'needs') {
        const asked = cards.find((card) => card.kind === 'send' || card.kind === 'review');
        return asked ? { line: asksWords(asked, t), view: asked.decidedBy ? null : 'review' } : null;
    }
    return hasOutput(run) ? { line: t('cowork_task.talk.run_done', 'Done. Your result is ready.'), view: 'result' } : { line: runLine(run, t), view: null };
}

function showEnd({ line, view }: Told, nav: Nav, withBee: boolean, chat: TaskConversation) {
    if (!line && !view) return;
    const show = withBee && nav.tab === 'overview' && nav.view === 'overview';
    if (show && view) nav.setView(view);
    if (view === 'review') chat.say(line);
    else if (!(show && view)) chat.notify(line);
}

/**
 * A run its owner started on this page (by hand, or by approving one that was due) is told as it ends, and what they
 * waited for opens (the result, or the question it stopped for), unless they went on to something else.
 */
function useRunEnd(facts: Facts, nav: Nav, withBee: boolean, chat: TaskConversation) {
    const { t } = useTranslation();
    const before = useRef<{ id: string | null } | null>(null);
    const { live, latest, firstRun, cards } = facts;
    useLayoutEffect(() => {
        if (firstRun) before.current ??= { id: latest?.id ?? null };
        const from = before.current;
        if (!from || live || !latest || latest.id === from.id) return;
        const told = latest.status === 'stopped' ? STOPPED_RUN : endOf(latest, { cards }, t);
        if (!told) return;
        before.current = null;
        showEnd(told, nav, withBee, chat);
    }, [live, latest, firstRun, cards, withBee, nav, chat, t]);
    return { begin: () => { before.current = { id: latest?.id ?? null }; }, giveUp: () => { before.current = null; } };
}

/** Stop what is on the go. Until the server says that it has ended it is being stopped; then that is said. */
function useStop(item: CoworkItem, facts: Facts, say: (line: string) => void, refused: (error: unknown) => void) {
    const { t } = useTranslation();
    const { stop } = useCoworkItemActions(item.id);
    const once = useOnce();
    const [asked, setAsked] = useState<keyof typeof STOPPED | null>(null);
    const { live, plan } = facts;
    const told = useRef<() => void>(() => undefined);
    useLayoutEffect(() => {
        told.current = () => {
            clearStopping(item.id);
            if (!asked) return;
            setAsked(null);
            const [key, en] = STOPPED[asked];
            say(t(key, en));
        };
    });
    useEffect(() => { if (!live) told.current(); }, [live, asked]);
    const stopNow = () => once(async () => {
        const firstSteps = !plan?.draft;
        const made = facts.liveKind === 'making';
        markStopping(item);
        try {
            const { stopped, what = made ? 'making' : 'run' } = await stop.mutateAsync();
            if (stopped !== true) throw new Error(t('cowork_task.stop_failed', 'Couldn’t stop the assignment. Check its current status.'));
            setAsked(what === 'making' && firstSteps ? 'first_making' : what);
        } catch (error) { clearStopping(item.id); refused(error); }
    });
    return { stopNow, stopping: stop.isPending || facts.liveKind === 'stopping' };
}

export function useTaskActions({ item, facts, nav, withBee, chat }: { item: CoworkItem; facts: Facts; nav: Nav; withBee: boolean; chat: TaskConversation }) {
    const { t, locale } = useTranslation();
    const { runNow, change } = useCoworkItemActions(item.id);
    const once = useOnce();
    const runEnd = useRunEnd(facts, nav, withBee, chat);
    const say = chat.notify;
    const refused = (error: unknown) => say(messageOf(error, t('cowork_task.failed', 'That did not work. Try again.')));
    /** Start a run now, without a question. */
    const start = () => once(async () => {
        say('');
        const restore = nav.followRetry();
        runEnd.begin();
        try {
            await runNow.mutateAsync();
        } catch (error) {
            runEnd.giveUp();
            restore?.();
            refused(error);
        }
    });
    const run = () => { if (runReaches(item, facts.plan)) nav.setView('run'); else start(); };
    const setActive = (isActive: boolean) => once(async () => {
        try {
            await change.mutateAsync(isActive && item.inactiveReason === 'owner' ? { isActive, resumeFrom: 'owner' } : { isActive });
            say(switchedWords(isActive, item, t, locale));
        } catch (error) {
            say(switchRefusal(error, t) ?? messageOf(error, t('cowork_task.failed', 'That did not work. Try again.')));
            // Its one moment passed while it was paused: a new one is chosen first.
            if (refusalCode(error) === 'cowork_time_passed') nav.openSetting('when');
        }
    });
    const { stopNow, stopping } = useStop(item, facts, say, refused);
    return { run, start, pause: () => setActive(false), resume: () => setActive(true), stop: stopNow, stopping, busy: runNow.isPending || change.isPending };
}

export type TaskActions = ReturnType<typeof useTaskActions>;
