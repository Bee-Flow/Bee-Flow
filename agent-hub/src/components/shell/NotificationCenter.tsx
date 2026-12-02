import { useState, useEffect, useCallback, useRef } from 'react';
import { IconTrigger, NotificationStyles, ResultModal, RowTrigger } from './notifications/NotificationChrome';
import type { ResultModalData } from './notifications/NotificationChrome';
import NotificationDrawer from './notifications/NotificationDrawer';
import type { RunningEntry } from './notifications/NotificationDrawer';
import { isResult } from './notifications/NotificationRow';
import type { NotificationRowActions } from './notifications/NotificationRow';
import { resolveChatTarget, startReconnect, useNotifications } from './notifications/useNotifications';
import type { AppNotification } from './notifications/useNotifications';
import { useOptionalNavigation } from '../../authedApp/NavigationContext';
import { useTranscribingMeetingsQuery, type TranscribingMeeting } from '@/api/queries/meetingLibrary';
import type { CoworkItem } from '@/api/cowork.types';
import { isMaking } from '@/api/coworkState';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { projectRoutePath } from '@/utils/projectRoutes';
import { navigate } from '@/router/history';
import { APPROVALS_PATH, useWork } from '../cowork/workCounts';

/** Hand a finished run to the chat surface, on the thread it belongs to. */
async function continueInChat(n: AppNotification | null | undefined, title: string | undefined, content: string) {
    const { agentId, conversationId } = await resolveChatTarget(n);
    window.dispatchEvent(new CustomEvent('openDirectChatWithContext', {
        detail: { title, content, agentId, conversationId, surface: n?.category === 'cowork' ? 'cowork' : 'automation' },
    }));
}

/** What Bee is doing now, as the drawer's "Running" rows: the assignments on the go, then the meetings being transcribed. */
function runningEntries(t: TranslateFn, assignments: readonly CoworkItem[], meetings: readonly TranscribingMeeting[], open: (href: string) => void): RunningEntry[] {
    return [
        ...assignments.map((item): RunningEntry => ({
            id: `assignment:${item.id}`,
            title: item.title || t('assignments.untitled', 'Untitled assignment'),
            meta: isMaking(item.planJob) ? t('cowork_home_flow.setup.making', 'Making and testing the steps') : t('assignments.drawer.running_meta', 'Bee is working on it'),
            onOpen: () => open(`/app/cowork/${encodeURIComponent(item.id)}`),
        })),
        // A meeting opens where it lives: in its project, or in Meetings.
        ...meetings.map((m): RunningEntry => ({
            id: `meeting:${m.id}`,
            title: m.title || t('meetings.untitled', 'Untitled meeting'),
            meta: t('meetings_page.status_transcribing', 'Transcribing'),
            onOpen: () => open(m.projectId ? projectRoutePath(m.projectId, 'meetings', m.id) : `/app/meetings/${encodeURIComponent(m.id)}`),
        })),
    ];
}

const NO_MEETINGS: TranscribingMeeting[] = [];

/**
 * The bell and the notifications drawer (proposal 5.9).
 *
 * Two trigger variants:
 *  - 'row'  (default): full-width sidebar-style row with icon + label + badge.
 *  - 'icon'           : compact icon-only button (badge overlaid), for a top bar.
 *
 * The number on the bell is what waits for the member ("Needs you"); unread updates show as a dot. The drawer
 * itself is notifications/NotificationDrawer.tsx: Needs you, Running (assignments on the go and, while the drawer
 * is open, meetings being transcribed), Updates. The inbox data is
 * notifications/useNotifications.ts, one update row notifications/NotificationRow.tsx.
 */
export default function NotificationCenter({ variant = 'row' }: { variant?: 'row' | 'icon' } = {}) {
    const [open, setOpen] = useState(false);
    const [beside, setBeside] = useState<'menu' | 'rail' | null>(null);
    const anchorRef = useRef<HTMLDivElement>(null);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [resultModal, setResultModal] = useState<ResultModalData | null>(null);
    const { t } = useTranslation();
    const inbox = useNotifications();
    const work = useWork();
    const transcribing = useTranscribingMeetingsQuery(open).data ?? NO_MEETINGS;
    const { notifications, fetchNotifications, markRead } = inbox;

    useAdjustOnChange([open], () => { if (open) setExpandedId(null); });
    useEffect(() => {
        if (open) fetchNotifications();
    }, [open, fetchNotifications]);

    const openInDirectChat = useCallback(async (title: string | undefined, content: string, notifId?: string) => {
        setResultModal(null);
        const n = notifId ? notifications.find(x => x.id === notifId) : null;
        await continueInChat(n, title, content);
    }, [notifications]);

    const navigation = useOptionalNavigation();
    const openSettings = navigation ? () => { setOpen(false); navigation.navigateToPage('settings/notifications'); } : null;

    const actions = rowActions({ markRead, setOpen, expandedId, setExpandedId, deleteNotification: inbox.deleteNotification, openInDirectChat });
    const isIcon = variant === 'icon';
    const Trigger = isIcon ? IconTrigger : RowTrigger;

    // An item's page, by its address (an assignment: what waits is at the top of its Overview).
    const openPage = (href: string) => {
        setOpen(false);
        navigate(href);
    };
    const openAssignment = (id: string) => openPage(`/app/cowork/${encodeURIComponent(id)}`);

    return (
        <div className="relative" ref={anchorRef}>
            <Trigger open={open} count={{ waiting: work.waiting.total, unread: inbox.unreadCount }} onToggle={() => { setBeside(besideOf(anchorRef.current)); setOpen(o => !o); }} />

            <NotificationDrawer
                open={open}
                beside={beside}
                onClose={() => setOpen(false)}
                waiting={work.cards}
                otherApprovals={work.waiting.otherApprovals}
                hasApprovals={work.hasApprovals}
                running={runningEntries(t, work.running, transcribing, openPage)}
                notifications={notifications}
                unreadCount={inbox.unreadCount}
                loading={inbox.loading}
                onMarkAllRead={inbox.markAllRead}
                expandedId={expandedId}
                actions={actions}
                onOpenAssignment={openAssignment}
                onOpenApprovals={() => { setOpen(false); navigate(APPROVALS_PATH); }}
                onOpenSettings={openSettings}
            />

            {/* AI Task Result Modal (still surfaced from notifications) */}
            {resultModal && (
                <ResultModal
                    modal={resultModal}
                    onClose={() => setResultModal(null)}
                    onDiscuss={() => openInDirectChat(resultModal.title, resultModal.content, resultModal.notifId)}
                />
            )}

            <NotificationStyles />
        </div>
    );
}

/**
 * What the bell stands in when it is pressed: the open menu or its icon rail, so the drawer opens right beside it
 *. On a phone the menu is itself a drawer, and outside the sidebar there is nothing to stand beside.
 */
function besideOf(bell: HTMLElement | null): 'menu' | 'rail' | null {
    if (!bell || bell.closest('[data-testid="sidebar-drawer"]')) return null;
    if (bell.closest('[data-testid="shell-rail"]')) return 'rail';
    return bell.closest('[data-testid="sidebar"], [data-testid="studio-rail"]') ? 'menu' : null;
}

/** What the rows can do, wired to the inbox and the panel's open/expanded state. */
function rowActions({ markRead, setOpen, expandedId, setExpandedId, deleteNotification, openInDirectChat }: {
    markRead: (id: string) => Promise<void>;
    setOpen: (open: boolean) => void;
    expandedId: string | null;
    setExpandedId: (id: string | null) => void;
    deleteNotification: (id: string) => Promise<void>;
    openInDirectChat: (title: string | undefined, content: string, notifId?: string) => Promise<void>;
}): NotificationRowActions {
    const toggleExpand = (n: AppNotification) => {
        if (expandedId === n.id) {
            setExpandedId(null);
        } else {
            setExpandedId(n.id);
            if (!n.read) markRead(n.id);
        }
    };

    // Notifications that carry an in-app `link` (e.g. support replies)
    // deep-link to the relevant screen, through the same history + popstate
    // path the app already uses to open overlays from the URL.
    const navigateToLink = (n: AppNotification) => {
        if (!n?.link) return;
        if (!n.read) markRead(n.id);
        setOpen(false);
        try {
            window.history.pushState({ page: 'settings' }, '', n.link);
            window.dispatchEvent(new PopStateEvent('popstate'));
        } catch (_) {
            window.location.assign(n.link);
        }
    };

    return {
        // A link-bearing notification IS its destination — an approval
        // request, a support reply. One click goes there; expand-then-Open
        // was two clicks for the only action anyone takes. Results
        // (ai_task/cowork) keep expanding: their payload is the message.
        onActivate: (n) => (n.link && !isResult(n) ? navigateToLink(n) : toggleExpand(n)),
        onDelete: async (id) => {
            await deleteNotification(id);
            if (expandedId === id) setExpandedId(null);
        },
        onNavigateLink: navigateToLink,
        // The one action on a finished run: continue it in the right chat.
        onOpenResultInChat: async (n, body) => {
            if (!n.read) markRead(n.id);
            setOpen(false);
            await continueInChat(n, n.title, body);
        },
        onOpenInDirectChat: (title, content, notifId) => { openInDirectChat(title, content, notifId); },
        onReconnect: (provider) => { startReconnect(provider); },
    };
}
