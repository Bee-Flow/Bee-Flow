// The sidebar's "Chats" section: the conversations, grouped by date. Split out
// of Sidebar.jsx without a change in behaviour.
import { Pin } from 'lucide-react';
import { useState } from 'react';
import ConvRowJs from './ConvRow';
import type { ConvRowProps } from './ConvRow';
import { agentBadgeFor, conversationActions, groupConversationsByDate } from './sidebarConversations';
import type { SidebarAgent, SidebarConversation } from './sidebarConversations';
import { SECTION_LBL } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;

// ConvRow is TypeScript now; the alias keeps the compiled text.
const ConvRow = ConvRowJs;

/** What ConvRow's menu does with a conversation (rename, pin, label, file). */
export type ConvRowHandlers = Required<Pick<ConvRowProps, 'conversationLabels' | 'projects'>>
    & Pick<ConvRowProps, 'activeProjectId' | 'onRenameConversation' | 'onPinConversation' | 'onLabelConversation' | 'onDeleteLabel' | 'onEditLabel' | 'onCreateLabel' | 'onMoveToProject' | 'onShareToProject'>;

export interface RecentChatsProps {
    t: Translate;
    isOpen: boolean;
    convs: SidebarConversation[];
    /** Whether an agent or direct chat is chosen: the empty list says "no chats yet", not "pick one". */
    hasChatTarget: boolean;
    actions: ReturnType<typeof conversationActions>;
    agents: SidebarAgent[];
    rowHandlers: ConvRowHandlers;
    /** The agent being chatted with, for the "this agent" filter of the all-chats list. */
    filterAgent?: SidebarAgent | null;
}

/** "All / this agent": a filter on the one timeline, not a setting. */
function AgentFilterChip({ t, agent, only, setOnly }: { t: Translate; agent: SidebarAgent; only: boolean; setOnly: (v: boolean) => void }) {
    const chip = (active: boolean) => `px-1.5 py-0.5 rounded-md text-[10px] font-medium transition-colors ${active
        ? 'bg-[var(--bg-tertiary)] text-[var(--text-primary)]'
        : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'}`;
    return (
        <div role="group" aria-label={t('shell_nav.chats_filter_label', 'Show chats')} className="flex items-center gap-0.5" data-testid="chats-filter">
            <button type="button" className={chip(!only)} aria-pressed={!only} onClick={() => setOnly(false)} data-testid="chats-filter-all">
                {t('shell_nav.chats_filter_all', 'All')}
            </button>
            <button type="button" className={`${chip(only)} max-w-[110px] truncate`} aria-pressed={only} onClick={() => setOnly(true)} title={agent.name} data-testid="chats-filter-agent">
                {t('shell_nav.chats_filter_agent', 'This agent')}
            </button>
        </div>
    );
}

export default function RecentChats({ t, isOpen, convs: allConvs, hasChatTarget, actions, agents, rowHandlers, filterAgent = null }: RecentChatsProps) {
    const [onlyAgent, setOnlyAgent] = useState(false);
    const chip = actions.isAllChats && filterAgent ? filterAgent : null;
    const convs = chip && onlyAgent ? allConvs.filter(c => c.agent_id === chip.id && c._source !== 'direct') : allConvs;
    return (
        <div className={`flex flex-col ${isOpen ? '' : 'hidden'}`}>
            {/* Sticky: scrolling a long history keeps the heading (and its
                filter) in view above the rows. */}
            <div className="sticky top-0 z-[1] bg-[var(--bg-secondary)] flex items-center justify-between px-3 h-9 select-none" data-testid="sidebar-chats-header">
                <span className={SECTION_LBL}>{t('sidebar.chats')}</span>
                {chip
                    ? <AgentFilterChip t={t} agent={chip} only={onlyAgent} setOnly={setOnlyAgent} />
                    : convs.length > 0 && (
                        <span className="text-[10px] text-[var(--text-tertiary)] font-medium tabular-nums">{convs.length}</span>
                    )}
            </div>

            <div className="px-1.5 pb-1">
                {isOpen ? (convs.length === 0 ? (
                    <p className="px-3 py-2 text-[12px] text-[var(--text-tertiary)]">
                        {hasChatTarget || actions.isAllChats ? t('sidebar.no_chats_yet') : t('sidebar.select_agent_to_begin')}
                    </p>
                ) : (
                    groupConversationsByDate(convs, t).map(group => (
                        <div key={group.label} className="mt-3 first:mt-0">
                            <h3 className={`px-3 py-1 text-[10px] font-bold uppercase tracking-widest ${group.isPinned ? 'text-[var(--accent-primary)]' : 'text-gray-500'}`}>
                                {group.isPinned && <Pin className="w-2.5 h-2.5 inline mr-1 -mt-0.5 -rotate-45" />}
                                {group.label}
                            </h3>
                            <div className="space-y-px">
                                {group.items.map(c => (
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
                                ))}
                            </div>
                        </div>
                    ))
                )) : null}
            </div>
        </div>
    );
}
