/**
 * What Bee says after something was done with an assignment, and what a run would do before it is started. Only what
 * holds: "it runs by itself from now on" is never said of one that stays paused, waits for a time or runs once.
 */
import type { PlanState } from '@/api/coworkPlan.types';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { dueOnce } from '@/utils/coworkTaskState';
import { startsByItself } from '../coworkTaskStatus';
import { nextMoment, planMayDo } from './coworkTaskModel';
import { recipientsOf } from './coworkTaskSendsModel';

type Clock = Pick<CoworkItem, 'isActive' | 'nextRunAt' | 'repeatInterval' | 'daysOfWeek' | 'triggerKind'>;

const lowerFirst = (text: string) => text.charAt(0).toLocaleLowerCase() + text.slice(1);

/** The steps were approved: what happens now. */
export function approvedWords(activation: PlanState['activation'], item: Clock | null | undefined, t: TranslateFn, locale: string): string {
    if (activation === 'choose_time') return t('cowork_task.talk.approved_choose_time', 'Approved. Choose when it runs; until then it waits.');
    if (activation === 'paused') return t('cowork_task.talk.approved_paused', 'Approved. It is still paused: resume it when it may run.');
    if (item && dueOnce({ ...item, isActive: true })) return t('cowork_task.talk.approved_now', 'Approved. It starts right away, and its result appears here.');
    const next = item ? nextMoment({ ...item, isActive: true }, t, locale) : null;
    if (next && item && !startsByItself(item)) return t('cowork_task.talk.approved_once', 'Approved. It runs once: {when}.', { when: lowerFirst(next) });
    if (next) return t('cowork_task.talk.approved_next', 'Approved. It runs by itself from now on. Next run: {when}.', { when: lowerFirst(next) });
    return item && startsByItself(item)
        ? t('cowork_task.talk.approved_event', 'Approved. It starts by itself from now on.')
        : t('cowork_task.talk.approved', 'Approved. Run it whenever you like.');
}

/** Paused or resumed. */
export function switchedWords(on: boolean, item: Clock, t: TranslateFn, locale: string): string {
    if (!on) return t('cowork_task.talk.paused', 'Paused. Nothing runs until you resume it.');
    const next = nextMoment({ ...item, isActive: true }, t, locale);
    return next ? t('cowork_task.talk.resumed_next', 'It is on again. Next run: {when}.', { when: lowerFirst(next) }) : t('cowork_task.talk.resumed', 'It is on again.');
}

/** A run it can do something with beyond telling its owner: it changes something, or sends to somebody else. */
export function runReaches({ enabledApps }: Pick<CoworkItem, 'enabledApps'>, plan: PlanState | undefined): boolean {
    const permissions = plan?.approved?.permissions ?? plan?.draft?.permissions;
    if (permissions) return permissions.sends === 'others' || permissions.grants.some((grant) => grant.effect !== 'reads');
    return !(Array.isArray(enabledApps) && enabledApps.length === 0);
}

/** What a run would change and to whom it would send, for the question before it; '' when only Bee knows as it runs. */
export function runEffectWords(item: CoworkItem, plan: PlanState | undefined, t: TranslateFn): string {
    if (!plan?.draft) return '';
    const changes = planMayDo(plan, t).change;
    const to = recipientsOf({ item, mode: 'steps', plan }, t);
    return [
        changes.length > 0 ? t('cowork_task.run_ask.changes', 'It may change: {what}.', { what: changes.join(', ') }) : '',
        to.length > 0 ? t('cowork_task.run_ask.sends', 'It sends to: {who}.', { who: to.join(', ') }) : '',
    ].filter(Boolean).join(' ');
}
