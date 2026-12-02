/**
 * What can be done with an assignment, in the header of its page: the same row in both views and on every tab. Run now
 * and Pause or Resume; Stop instead of them while something is on the go (Stopping until it ended; nothing to stop while
 * its one start is still to come: that can be paused); the rest in the menu. A button that cannot
 * be used now says why (its tooltip); the page says what to do about it.
 */
import { CalendarClock, History, Pause, Play, Settings, Share2, Square, Trash2, UserRoundPlus } from 'lucide-react';
import { Button } from '@/ui/Button';
import { Menu, type MenuItem } from '@/ui/Menu';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { isMailTriggerItem } from '../mailTrigger';
import { oneOffRan } from '@/utils/coworkTaskState';
import { heldWords } from './CoworkTaskHeader';
import type { TaskActions } from './useTaskActions';
import type { Facts } from './useTaskFacts';

/** It is over (its one run was), or an event starts it: there is nothing to pause. */
const canSwitch = (item: CoworkItem): boolean => (item.isActive !== false && !oneOffRan(item))
    || (item.isActive === false && item.inactiveReason !== 'ended' && item.inactiveReason !== 'choose_time' && item.inactiveReason !== 'review');

export function QuickButtons({ item, facts, actions, t }: { item: CoworkItem; facts: Facts; actions: TaskActions; t: TranslateFn }) {
    if (facts.live && facts.liveKind !== 'starting') {
        // It keeps the focus while it is being stopped: what takes a while is not taken from under the keyboard.
        const { stopping } = actions;
        return <Button variant="secondary" icon={Square} aria-disabled={stopping} aria-busy={stopping} className={stopping ? 'cursor-default opacity-60' : undefined}
            onClick={stopping ? undefined : actions.stop} data-testid="cowork-task-stop">
            {stopping ? t('cowork_task.action.stopping', 'Stopping…') : t('cowork_task.action.stop', 'Stop')}
        </Button>;
    }
    const byMail = isMailTriggerItem({ triggerKind: item.triggerKind ?? null, trigger: item.trigger });
    const why = byMail ? t('cowork_task.held.by_mail', 'It starts when a new e-mail arrives, so it cannot be started by hand.') : heldWords(facts.heldBy, t);
    const paused = item.isActive === false;
    return <>
        <Button variant="secondary" icon={Play} disabled={!!why || actions.busy} title={why ?? undefined} onClick={actions.run} data-testid="cowork-task-run-now">{t('cowork_task.action.run_now', 'Run now')}</Button>
        {canSwitch(item) && <Button variant="ghost" icon={paused ? Play : Pause} disabled={actions.busy} onClick={paused ? actions.resume : actions.pause}>
            {paused ? t('cowork_task.action.resume', 'Resume') : t('cowork_task.action.pause', 'Pause')}
        </Button>}
    </>;
}

/** Everything else that can be done with it. */
export function MoreActions({ facts, onOpen, t }: { facts: Facts; onOpen: (what: 'share' | 'when' | 'settings' | 'runs' | 'give' | 'delete') => void; t: TranslateFn }) {
    const item = (id: Parameters<typeof onOpen>[0], label: string, icon: MenuItem['icon'], over: Partial<MenuItem> = {}): MenuItem => ({ id, label, icon, onSelect: () => onOpen(id), ...over });
    return <Menu label={t('cowork_task.action.more', 'More actions')} items={[
        item('share', t('cowork_task.more.share', 'Share'), Share2),
        item('when', t('cowork_task.action.change_time', 'Change when it runs'), CalendarClock),
        item('settings', t('cowork_task.set.heading', 'Settings'), Settings),
        item('runs', t('cowork_task.history.runs', 'Runs'), History),
        item('give', t('cowork_task.action.give', 'Give away'), UserRoundPlus),
        item('delete', t('cowork_clarity.delete', 'Delete'), Trash2, { danger: true, disabled: facts.live }),
    ]} />;
}
