// The lists in the sidebar's middle (proposal 3.1): Pinned (what the person
// pinned: projects, favourite agents, then chats; absent while nothing is)
// and Recent chats (the eight most recent,
// then "All chats", which opens the Chats place). Each heading folds; the
// choice is remembered per person under its own key ('pinned', 'recent').
//
// Recent chats takes all the height the places leave and is the one part of
// the sidebar that scrolls, under a heading that stays put. Pinned is as tall
// as its rows; only someone who pinned more than PINNED_FREE gets a capped,
// scrolling Pinned, so the recent chats never lose their room.
import { ChevronDown, MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import type React from 'react';
import ConvRowJs from './ConvRow';
import type { ConvRowProps } from './ConvRow';
import { agentBadgeFor, conversationActions } from './sidebarConversations';
import type { SidebarAgent, SidebarConversation } from './sidebarConversations';
import { ROW, ROW_ACTIVE, ROW_IDLE, SECTION_LBL, readExpanded, writeExpanded } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;

// ConvRow is TypeScript now; the alias keeps the compiled text.
const ConvRow = ConvRowJs;

/** How many recent chats the sidebar lists before "All chats". */
export const RECENT_LIMIT = 8;

/** Up to this many pinned rows the Pinned section never scrolls. */
const PINNED_FREE = 5;

/** What ConvRow's menu does with a conversation (rename, pin, label, file). */
export type ConvRowHandlers = Required<Pick<ConvRowProps, 'conversationLabels' | 'projects'>>
    & Pick<ConvRowProps, 'activeProjectId' | 'onRenameConversation' | 'onPinConversation' | 'onLabelConversation' | 'onDeleteLabel' | 'onEditLabel' | 'onCreateLabel' | 'onMoveToProject' | 'onShareToProject'>;

export interface RecentChatsProps {
    t: Translate;
    convs: SidebarConversation[];
    actions: ReturnType<typeof conversationActions>;
    agents: SidebarAgent[];
    rowHandlers: ConvRowHandlers;
    /** Opens the Chats place (every chat, with a filter). */
    onOpenAllChats: () => void;
    /** The Chats place is on screen: "All chats" is shown as where you are. */
    allChatsActive?: boolean;
    /** The element that scrolls (the recent chats): an open nav panel closes when it does. */
    scrollRef?: React.RefObject<HTMLDivElement | null>;
    /** The pinned projects and favourite agents (PinnedPlaces), above the pinned chats, and how many rows they are. */
    pinnedPlaces?: { rows: React.ReactNode; count: number } | null;
}

const stamp = (c: SidebarConversation) => {
    const raw = c.updated_at || c.created_at;
    return raw ? new Date(raw).getTime() : 0;
};

/** The pinned chats, and the most recent of the rest (newest first, at most `limit`). */
export function splitSidebarChats(convs: readonly SidebarConversation[], limit = RECENT_LIMIT): { pinned: SidebarConversation[]; recent: SidebarConversation[] } {
    const pinned = convs.filter(c => !!c.pinned);
    const recent = convs.filter(c => !c.pinned).sort((a, b) => stamp(b) - stamp(a)).slice(0, limit);
    return { pinned, recent };
}

function useFold(key: string): [boolean, () => void] {
    const [open, setOpen] = useState(() => readExpanded(key, true));
    return [open, () => setOpen(v => { writeExpanded(key, !v); return !v; })];
}

function SectionHeading({ id, label, open, onToggle }: { id: string; label: string; open: boolean; onToggle: () => void }) {
    return (
        <h2 className="m-0 sticky top-0 [z-index:1] bg-[var(--ui-bg-app)]">
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                aria-controls={id}
                className="w-full flex items-center justify-between px-3 h-8 rounded-[var(--ui-radius-sm)] select-none hover:bg-[var(--ui-bg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
            >
                <span className={SECTION_LBL}>{label}</span>
                <ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 text-[var(--ui-text-subtle)] transition-transform ${open ? '' : '-rotate-90'}`} />
            </button>
        </h2>
    );
}

export default function RecentChats({ t, convs, actions, agents, rowHandlers, onOpenAllChats, allChatsActive = false, scrollRef, pinnedPlaces = null }: RecentChatsProps) {
    const [pinnedOpen, togglePinned] = useFold('pinned');
    const [recentOpen, toggleRecent] = useFold('recent');
    const { pinned, recent } = splitSidebarChats(convs);
    const pinnedCount = pinned.length + (pinnedPlaces?.count ?? 0);
    const row = (c: SidebarConversation) => (
        <ConvRow
            key={c.id}
            conv={c}
            t={t}
            active={actions.convIsActive(c)}
            selectConv={actions.selectConv}
            deleteConv={actions.deleteConv}
            {...rowHandlers}
            agentBadge={actions.isAllChats ? agentBadgeFor(c, agents) : null}
        />
    );
    return (
        <div className="flex-1 min-h-0 flex flex-col gap-2 px-1.5 pt-2">
            {pinnedCount > 0 && (
                <section
                    aria-label={t('shell.pinned', 'Pinned')}
                    data-testid="sidebar-pinned"
                    className={`flex-shrink-0 ${pinnedCount > PINNED_FREE ? 'max-h-[40%] overflow-y-auto custom-scrollbar' : ''}`}
                >
                    <SectionHeading id="sidebar-pinned-list" label={t('shell.pinned', 'Pinned')} open={pinnedOpen} onToggle={togglePinned} />
                    {pinnedOpen && <div id="sidebar-pinned-list" className="space-y-px">{pinnedPlaces?.rows}{pinned.map(row)}</div>}
                </section>
            )}
            <section
                ref={scrollRef}
                aria-label={t('shell.recent_chats', 'Recent chats')}
                data-testid="sidebar-recent-chats"
                className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pb-2"
            >
                <SectionHeading id="sidebar-recent-list" label={t('shell.recent_chats', 'Recent chats')} open={recentOpen} onToggle={toggleRecent} />
                {recentOpen && (
                    <div id="sidebar-recent-list" className="space-y-px">
                        {recent.length === 0 && pinned.length === 0 && (
                            <p className="px-3 py-2 text-[length:var(--ui-text-sm)] text-[var(--ui-text-subtle)]">{t('shell.no_chats_yet', 'No chats yet. Start one with New chat.')}</p>
                        )}
                        {recent.map(row)}
                        <button
                            type="button"
                            onClick={onOpenAllChats}
                            aria-current={allChatsActive ? 'page' : undefined}
                            className={`${ROW} ${allChatsActive ? ROW_ACTIVE : ROW_IDLE} text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]`}
                            data-testid="sidebar-all-chats"
                        >
                            <MessagesSquare className="w-4 h-4" aria-hidden="true" />
                            {t('shell.all_chats', 'All chats')}
                        </button>
                    </div>
                )}
            </section>
        </div>
    );
}
