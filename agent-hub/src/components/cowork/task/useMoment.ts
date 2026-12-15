/**
 * The moment an assignment is at (./taskMoment.ts) as its page sees it: what the server says, and what Bee is busy
 * with; and what each of its next steps does (./MomentActions.tsx), the same in the orb's view and the advanced one.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fixCoworkPlanWiring } from '@/api/coworkPlanApi';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import type { MomentDoes } from './MomentActions';
import { mailAdvice } from './mailAdvice';
import { aboutLastRun } from '../coworkNeedsModel';
import { isSetting, type OrbView } from './CoworkTaskOrb';
import { taskMoment, type LiveKind, type MomentFacts, type TaskMoment } from './taskMoment';
import type { TaskActions } from './useTaskActions';
import type { TaskConversation } from './useTaskConversation';
import type { Facts } from './useTaskFacts';
import type { Nav } from './useTaskNavigation';

interface Page { item: CoworkItem; facts: Facts; nav: Nav; chat: TaskConversation; actions: TaskActions; withBee: boolean; rebuild: () => void }

/** A change is worked out for this page before the server's job shows on the plan. */
const liveOf = (facts: Facts, chat: TaskConversation): LiveKind | null => facts.liveKind ?? (chat.changing ? 'changing' : null);

function askingOf(chat: TaskConversation): MomentFacts['asking'] {
    if (chat.dialog.isPending) return 'thinking';
    return chat.deciding ?? (chat.saving ? 'saving' : null);
}

function pendingOf(facts: Facts, chat: TaskConversation): MomentFacts['pending'] {
    if (chat.pending.length === 0) return null;
    return facts.plan?.draft ? 'test' : 'save';
}

function factsOf({ item, facts, chat }: Page, t: TranslateFn, locale: string): MomentFacts {
    return {
        item, plan: facts.plan, planFailed: facts.planFailed, latest: facts.latest, failedTest: facts.lastTest, live: liveOf(facts, chat), needs: facts.cards,
        change: !!chat.proposal, pending: pendingOf(facts, chat), asking: askingOf(chat), here: facts.here, locale, t,
    };
}

/** Put the order of the steps right; Bee says what she did. */
function useWiringFix(id: string, say: (line: string) => void, t: TranslateFn) {
    const client = useQueryClient();
    return useMutation<unknown, Error, void>({
        mutationFn: () => fixCoworkPlanWiring(id),
        onSuccess: () => {
            say(t('cowork_home.done.fixed', 'Fixed. Cowork is testing the steps once; nothing is sent.'));
            return client.invalidateQueries({ queryKey: ['cowork'] });
        },
    });
}

/** In the advanced view a part is a tab or a row of Settings. */
function openPlain(nav: Nav, view: OrbView): void {
    if (isSetting(view)) return nav.openSetting(view);
    if (view === 'steps') return nav.openTab('steps');
    if (view === 'result') return nav.setView('result');
    if (view === 'budget') return nav.openSetting('uses');
    return nav.openTab(view === 'history' ? 'runs' : 'overview');
}

/** Only use evidence from this plan, and only for an action about the run that produced it. */
function explainRun(moment: TaskMoment, facts: Facts, t: TranslateFn): TaskMoment {
    if (moment.kind !== 'fix' && moment.kind !== 'failed') return moment;
    if (moment.kind === 'fix' && !facts.cards.some(c => aboutLastRun(c) && c.runId === facts.latest?.id)) return moment;
    const advice = mailAdvice(facts.latest, facts.trace, t);
    if (!advice || !moment.more.some(a => a.do === 'ask')) return moment;
    const about = [advice.title, advice.evidence, advice.detail].filter(Boolean).join('. ');
    return { ...moment, message: advice.title, about, evidence: advice.evidence };
}

export function useMoment(page: Page): { moment: TaskMoment; does: MomentDoes } {
    const { item, facts, nav, chat, actions, withBee, rebuild } = page;
    const { t, locale } = useTranslation();
    const wiring = useWiringFix(item.id, chat.say, t);
    const moment = explainRun(taskMoment(factsOf(page, t, locale)), facts, t);
    const askToFix = () => {
        chat.suggest(t('cowork_task.talk.fix_this', 'Fix this: {what}', { what: moment.about ?? moment.message }));
    };
    const does: MomentDoes = {
        open: (view) => { if (withBee) nav.setView(view); else openPlain(nav, view); },
        act: {
            stop: actions.stop, run: actions.run, resume: actions.resume, retry: facts.reloadPlan, save: chat.savePending,
            test: facts.startTest, make: rebuild, fix_wiring: () => wiring.mutate(), ask: askToFix,
        },
        busy: actions.busy || actions.stopping || wiring.isPending || facts.startingTest,
        error: wiring.error,
    };
    return { moment, does };
}
