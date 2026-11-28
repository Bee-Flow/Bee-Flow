// The lists in the sidebar's middle: Pinned (what the person pinned:
// projects, favourite agents, then chats; absent while nothing is) and the
// chat history, which is every chat the person has (there is no Chats page):
// grouped by date, with sticky group headers, older chats loading as the list
// scrolls to its end, and a small filter (text and agent) above it. Each
// heading folds; the choice is remembered per person under its own key
// ('pinned', 'recent').
//
// The history takes all the height the places leave and is the one part of
// the sidebar that scrolls, under a heading and a filter that stay put. Pinned
// is as tall as its rows; only someone who pinned more than PINNED_FREE gets a
// capped, scrolling Pinned, so the history never loses its room.
import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import type React from 'react';
import ConvRowJs from './ConvRow';
import type { ConvRowProps } from './ConvRow';
import { agentOptions, filterChats, ALL_AGENTS, type ChatRow } from './chatFilters';
import { groupChatHistory } from './chatHistoryGroups';
import { setChatListAgent, setChatListText, useChatListFilter } from './chatListFilter';
import { agentBadgeFor, conversationActions } from './sidebarConversations';
import { useTranslation } from '@/hooks/useTranslation';
import type { SidebarAgent, SidebarConversation } from './sidebarConversations';
import { SECTION_LBL, readExpanded, writeExpanded } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;

// ConvRow is TypeScript now; the alias keeps the compiled text.
const ConvRow = ConvRowJs;

/** How many chats the history draws at first, and how many more each time its end is reached. */
export const HISTORY_PAGE = 40;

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
    /** The element that scrolls (the recent chats): an open nav panel closes when it does. */
    scrollRef?: React.RefObject<HTMLDivElement | null>;
    /** The pinned projects and favourite agents (PinnedPlaces), above the pinned chats, and how many rows they are. */
    pinnedPlaces?: { rows: React.ReactNode; count: number } | null;
}

const stamp = (c: SidebarConversation) => {
    const raw = c.updated_at || c.created_at;
    return raw ? new Date(raw).getTime() : 0;
};

/** The pinned chats, and the rest newest first. */
export function splitSidebarChats(convs: readonly SidebarConversation[]): { pinned: SidebarConversation[]; recent: SidebarConversation[] } {
    const pinned = convs.filter(c => !!c.pinned);
    const recent = convs.filter(c => !c.pinned).sort((a, b) => stamp(b) - stamp(a));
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

const FIELD = 'h-8 min-w-0 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 text-[length:var(--ui-text-sm)] text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';

/** The filter above the history: a text (title or agent name) and an agent. */
function HistoryFilter({ t, chats, agents }: { t: Translate; chats: readonly SidebarConversation[]; agents: SidebarAgent[] }) {
    const filter = useChatListFilter();
    const options = useMemo(() => agentOptions(chats as ChatRow[], agents, filter.agent, t), [chats, agents, filter.agent, t]);
    return (
        <div className="flex gap-1 px-1 pb-1" data-testid="sidebar-chat-filter">
            <label className="sr-only" htmlFor="sidebar-chats-filter">{t('shell.chats.filter', 'Filter chats')}</label>
            <input
                id="sidebar-chats-filter"
                type="search"
                value={filter.text}
                onChange={(e) => setChatListText(e.target.value)}
                placeholder={t('shell.chats.filter', 'Filter chats')}
                className={`${FIELD} flex-1 placeholder:text-[var(--ui-text-subtle)]`}
                data-testid="chats-filter"
            />
            <label className="sr-only" htmlFor="sidebar-chats-agent">{t('shell.chats.agent', 'Agent')}</label>
            <select
                id="sidebar-chats-agent"
                value={filter.agent}
                onChange={(e) => setChatListAgent(e.target.value)}
                className={`${FIELD} w-[96px] flex-shrink-0`}
                data-testid="chats-agent"
            >
                {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
        </div>
    );
}

interface HistoryListProps {
    t: Translate;
    groups: ReturnType<typeof groupChatHistory>;
    /** Every chat, and how many are left after the filter. */
    total: number;
    shown: number;
    scrollRef?: React.RefObject<HTMLDivElement | null>;
    onScroll: (e: React.UIEvent<HTMLDivElement>) => void;
    row: (c: SidebarConversation) => React.ReactNode;
}

/** The scrolling list: date groups under sticky headers, or why it is empty. */
function HistoryList({ t, groups, total, shown, scrollRef, onScroll, row }: HistoryListProps) {
    const note = (text: string) => <p className="px-3 py-2 text-[length:var(--ui-text-sm)] text-[var(--ui-text-subtle)]">{text}</p>;
    return (
        <div
            id="sidebar-recent-list"
            ref={scrollRef}
            onScroll={onScroll}
            data-testid="sidebar-history"
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden custom-scrollbar pb-2"
        >
            {total === 0 && note(t('shell.no_chats_yet', 'No chats yet. Start one with New chat.'))}
            {total > 0 && shown === 0 && note(t('shell.chats.no_match', 'No chats match this filter.'))}
            {groups.map(grp => (
                <div key={grp.id} role="group" aria-label={grp.label} className="space-y-px">
                    <h3 className={`m-0 sticky top-0 [z-index:1] bg-[var(--ui-bg-app)] px-3 pt-2 pb-1 ${SECTION_LBL}`}>{grp.label}</h3>
                    {grp.items.map(row)}
                </div>
            ))}
        </div>
    );
}

export default function RecentChats({ t, convs, actions, agents, rowHandlers, scrollRef, pinnedPlaces = null }: RecentChatsProps) {
    const { locale } = useTranslation();
    const [pinnedOpen, togglePinned] = useFold('pinned');
    const [recentOpen, toggleRecent] = useFold('recent');
    const filter = useChatListFilter();
    const filtering = !!filter.text.trim() || filter.agent !== ALL_AGENTS;
    const filtered = useMemo(
        () => (filtering ? filterChats(convs as ChatRow[], filter, agents, t) : convs),
        [convs, filter, filtering, agents, t],
    );
    const { pinned, recent } = splitSidebarChats(filtered);
    // Older chats are drawn as the list is scrolled to its end; a new filter starts from the top again.
    const filterKey = `${filter.text}\u0000${filter.agent}`;
    const [more, setMore] = useState({ filterKey, n: HISTORY_PAGE });
    const drawn = more.filterKey === filterKey ? more.n : HISTORY_PAGE;
    const groups = groupChatHistory(recent.slice(0, drawn), t, locale);
    const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
        const el = e.currentTarget;
        if (drawn < recent.length && el.scrollHeight - el.scrollTop - el.clientHeight < 240) setMore({ filterKey, n: drawn + HISTORY_PAGE });
    };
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
                aria-label={t('shell.history.title', 'Chats')}
                data-testid="sidebar-recent-chats"
                data-tour="sidebar-chats"
                className="flex-1 min-h-0 flex flex-col"
            >
                <SectionHeading id="sidebar-recent-list" label={t('shell.history.title', 'Chats')} open={recentOpen} onToggle={toggleRecent} />
                {recentOpen && (
                    <>
                        {(convs.length > 0 || filtering) && <HistoryFilter t={t} chats={convs} agents={agents} />}
                        <HistoryList
                            t={t}
                            groups={groups}
                            total={convs.length}
                            shown={filtered.length}
                            scrollRef={scrollRef}
                            onScroll={onScroll}
                            row={row}
                        />
                    </>
                )}
            </section>
        </div>
    );
}
