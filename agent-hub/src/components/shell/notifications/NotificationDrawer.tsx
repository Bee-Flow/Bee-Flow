/**
 * The notifications drawer (proposal 5.9), opened from the bell: a panel on the right, in three parts.
 *
 *   Waiting for you   what Bee needs from the member (Cowork's "Waiting for you"), each with the one button that opens it
 *   Running           what Bee is doing now (assignments on the go, meetings being transcribed)
 *   Updates           the notification inbox (./NotificationRow.tsx): results, replies, reminders, grouped by age
 *                     (Today, Earlier this week, Older), with an "Unread only" filter
 *
 * The bell's number is the count of "Waiting for you" (components/cowork/workCounts.ts), so an approval anywhere clears
 * the line here, the bell and the Cowork place together. "Mark all read" and the notification settings are in the footer,
 * with "Approvals" for someone who is part of one: the sidebar has no Approvals row, and the decided ones are a record
 * people go looking for while nothing waits.
 */
import { BellOff, Loader2, Repeat } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/ui/Button';
import { FilterChip } from '@/ui/FilterChip';
import { Drawer } from '@/ui/Drawer';
import { ListRow } from '@/ui/ListRow';
import { useTranslation } from '@/hooks/useTranslation';
import type { NeedCardData } from '@/components/cowork/coworkNeedsModel';
import { needLine } from '@/components/cowork/assignments/needWords';
import ApprovalsLine from '@/components/cowork/assignments/ApprovalsLine';
import { groupByAge, type AgeGroup } from './notificationAge';
import NotificationRow from './NotificationRow';
import type { NotificationRowActions } from './NotificationRow';
import type { AppNotification } from './useNotifications';

/** One thing Bee is doing now: an assignment on the go, a meeting being transcribed. Opening it goes to the item. */
export interface RunningEntry {
    id: string;
    title: string;
    /** What is happening, in a few words ("Bee is working on it", "Transcribing"). */
    meta: string;
    onOpen: () => void;
}

export interface NotificationDrawerProps {
    open: boolean;
    onClose: () => void;
    /** What the bell stands in, so the drawer opens right beside it; null on a phone (the drawer takes the screen). */
    beside?: 'menu' | 'rail' | null;
    waiting: readonly NeedCardData[];
    /** Approvals that wait on this person and are not one of Cowork's own messages: one line to Approvals. */
    otherApprovals: number;
    /** This person is part of an approval (waiting or decided): the footer keeps a way to the Approvals page. */
    hasApprovals?: boolean;
    running: readonly RunningEntry[];
    notifications: AppNotification[];
    unreadCount: number;
    loading: boolean;
    expandedId: string | null;
    actions: NotificationRowActions;
    onMarkAllRead: () => void;
    /** Open an assignment. */
    onOpenAssignment: (id: string) => void;
    /** Open the Approvals page. */
    onOpenApprovals: () => void;
    /** Opens Settings → Notifications; absent outside the app shell. */
    onOpenSettings?: (() => void) | null;
}

function Heading({ id, children }: { id: string; children: string }) {
    return <h3 id={id} className="m-0 mb-1 px-3 text-[length:var(--ui-text-xs)] font-semibold uppercase tracking-wide text-[var(--ui-text-muted)]">{children}</h3>;
}

function Waiting({ waiting, otherApprovals, onOpen, onApprovals }: { waiting: readonly NeedCardData[]; otherApprovals: number; onOpen: NotificationDrawerProps['onOpenAssignment']; onApprovals: () => void }) {
    const { t } = useTranslation();
    if (waiting.length === 0 && otherApprovals === 0) return null;
    return (
        <section aria-labelledby="notif-waiting" className="mb-6" data-testid="notif-waiting">
            <Heading id="notif-waiting">{t('assignments.drawer.waiting', 'Waiting for you ({count})', { count: waiting.length + otherApprovals })}</Heading>
            <ul className="m-0 list-none p-0">
                {otherApprovals > 0 && <li><ApprovalsLine count={otherApprovals} onOpen={onApprovals} /></li>}
                {waiting.map((need) => {
                    const line = needLine(need, t);
                    return (
                        <li key={need.key}>
                            <ListRow icon={Repeat} title={line.text} meta={t('sidebar.cowork', 'Cowork')} onOpen={() => onOpen(need.itemId)}
                                trailing={<Button size="sm" variant="secondary" onClick={() => onOpen(need.itemId)} aria-label={`${line.action}: ${line.text}`}>{line.action}</Button>} />
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

function Running({ running }: { running: readonly RunningEntry[] }) {
    const { t } = useTranslation();
    if (running.length === 0) return null;
    return (
        <section aria-labelledby="notif-running" className="mb-6" data-testid="notif-running">
            <Heading id="notif-running">{t('assignments.drawer.running', 'Running ({count})', { count: running.length })}</Heading>
            <ul className="m-0 list-none p-0">
                {running.map((entry) => (
                    <li key={entry.id}>
                        <ListRow icon={Loader2} title={entry.title} meta={entry.meta} onOpen={entry.onOpen} />
                    </li>
                ))}
            </ul>
        </section>
    );
}

/** The Updates heading: the section's name, and "Unread only" while there is something to narrow. */
function UpdatesHeading({ showFilter, unreadOnly, onUnreadOnly }: { showFilter: boolean; unreadOnly: boolean; onUnreadOnly: (on: boolean) => void }) {
    const { t } = useTranslation();
    return (
        <div className="mb-1 flex items-center justify-between gap-2 pr-1">
            <Heading id="notif-updates">{t('assignments.drawer.updates', 'Updates')}</Heading>
            {showFilter && <FilterChip label={t('assignments.drawer.unread_only', 'Unread only')} selected={unreadOnly} onChange={onUnreadOnly} />}
        </div>
    );
}

function Updates({ notifications, loading, expandedId, actions }: Pick<NotificationDrawerProps, 'notifications' | 'loading' | 'expandedId' | 'actions'>) {
    const { t } = useTranslation();
    const [unreadOnly, setUnreadOnly] = useState(false);
    const shown = useMemo(() => (unreadOnly ? notifications.filter(n => !n.read) : notifications), [notifications, unreadOnly]);
    const runs = useMemo(() => groupByAge(shown), [shown]);
    const ageLabel: Record<AgeGroup, string> = {
        today: t('assignments.drawer.age_today', 'Today'),
        this_week: t('assignments.drawer.age_this_week', 'Earlier this week'),
        older: t('assignments.drawer.age_older', 'Older'),
    };
    let body;
    if (loading && notifications.length === 0) body = <p role="status" className="m-0 px-3 py-4 text-[var(--ui-text-muted)]">{t('notifications.loading', 'Loading notifications...')}</p>;
    else if (shown.length === 0) {
        body = (
            <p className="m-0 flex items-center gap-2 px-3 py-4 text-[var(--ui-text-muted)]">
                <BellOff aria-hidden="true" className="size-4" />
                {unreadOnly ? t('assignments.drawer.no_unread', 'No unread updates.') : t('assignments.drawer.no_updates', 'No updates yet.')}
            </p>
        );
    } else {
        // Numbered across the runs: a row's index is its place in the whole list.
        let index = 0;
        body = runs.map(run => (
            <div key={run.group} role="group" aria-label={ageLabel[run.group]} data-testid={`notif-age-${run.group}`}>
                <h4 className="m-0 px-7 pb-0.5 pt-2 text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-subtle)]">{ageLabel[run.group]}</h4>
                {run.items.map(n => <NotificationRow key={n.id} n={n} index={index++} isExpanded={expandedId === n.id} actions={actions} />)}
            </div>
        ));
    }
    return (
        <section aria-labelledby="notif-updates" data-testid="notif-updates">
            <UpdatesHeading showFilter={notifications.length > 0} unreadOnly={unreadOnly} onUnreadOnly={setUnreadOnly} />
            <div className="-mx-4">{body}</div>
        </section>
    );
}

export default function NotificationDrawer(p: NotificationDrawerProps) {
    const { t } = useTranslation();
    const footer = (p.unreadCount > 0 || p.onOpenSettings || p.hasApprovals) ? (
        <>
            {p.hasApprovals && <Button variant="ghost" size="sm" onClick={p.onOpenApprovals} data-testid="notification-approvals">{t('sidebar.approvals', 'Approvals')}</Button>}
            {p.onOpenSettings && <Button variant="ghost" size="sm" onClick={p.onOpenSettings} data-testid="notification-settings">{t('shell_nav.notif_settings', 'Notification settings')}</Button>}
            {p.unreadCount > 0 && <Button variant="secondary" size="sm" onClick={p.onMarkAllRead}>{t('notifications.mark_all_read_title', 'Mark all as read')}</Button>}
        </>
    ) : undefined;
    return (
        // On the left, right beside the menu: the bell is at the menu's foot, and a panel at the far right was a screen away from it.
        <Drawer open={p.open} onClose={p.onClose} title={t('notifications.title', 'Notifications')} footer={footer} side="left" beside={p.beside}>
            <Waiting waiting={p.waiting} otherApprovals={p.otherApprovals} onOpen={p.onOpenAssignment} onApprovals={p.onOpenApprovals} />
            <Running running={p.running} />
            <Updates notifications={p.notifications} loading={p.loading} expandedId={p.expandedId} actions={p.actions} />
        </Drawer>
    );
}
