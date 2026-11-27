import { useMemo, useState } from 'react';
import { MessageSquare, MessagesSquare, PenLine, Users } from 'lucide-react';
import type { Project } from '@/api/queries/projects';
import DeleteConversationDialog from '@/components/shell/sidebar/DeleteConversationDialog';
import { groupConversationsByDate, type DeleteResult, type SidebarAgent } from '@/components/shell/sidebar/sidebarConversations';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { navigate, useLocation } from '@/router/history';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { ListRow } from '@/ui/ListRow';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { displayChatTitle } from '@/utils/chatTitle';
import { agentNameOf, agentOptions, ALL_AGENTS, filterChats, type AgentOption, type ChatRow, type Scope } from './chatFilters';
import ChatRowMenu, { LabelChips, type ChatRowHandlers } from './ChatRowMenu';

export type { ChatRow } from './chatFilters';

export interface ChatsPageProps {
    /** Every chat of this person, private and in projects. */
    chats: ChatRow[];
    agents: SidebarAgent[];
    projects: Project[];
    onOpen: (chat: ChatRow) => unknown;
    onDelete: (chat: ChatRow) => DeleteResult;
    onPin?: ((chat: ChatRow) => unknown) | null;
    onNewChat: () => void;
    /** Rename, labels, move to and share with a project: what the sidebar row's menu does. */
    rowHandlers?: ChatRowHandlers;
}

/** Where a chat lives, in words: "Private", or its project's name. */
function homeOf(chat: ChatRow, projects: readonly Project[], t: TranslateFn): string {
    if (!chat.project_id) return t('shell.chats.private', 'Private');
    return projects.find(p => p.id === chat.project_id)?.name || t('shell.chats.in_project', 'In a project');
}

const FIELD = cx('h-[var(--ui-height-control)] min-w-0 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]', TEXT_MD, FOCUS_RING);

interface ToolbarProps {
    text: string;
    onText: (v: string) => void;
    scope: Scope;
    onScope: (s: Scope) => void;
    agent: string;
    agents: readonly AgentOption[];
    onAgent: (a: string) => void;
}

/** The one toolbar row: the filter field, the agent and the scope chips. */
function ChatsToolbar({ text, onText, scope, onScope, agent, agents, onAgent }: ToolbarProps) {
    const { t } = useTranslation();
    return (
        <>
            <label className="sr-only" htmlFor="chats-filter">{t('shell.chats.filter', 'Filter chats')}</label>
            <input
                id="chats-filter"
                type="search"
                value={text}
                onChange={(e) => onText(e.target.value)}
                placeholder={t('shell.chats.filter', 'Filter chats')}
                className={cx(FIELD, 'w-full flex-1 placeholder:text-[var(--ui-text-subtle)] sm:max-w-[320px]')}
                data-testid="chats-filter"
            />
            <label className="sr-only" htmlFor="chats-agent">{t('shell.chats.agent', 'Agent')}</label>
            <select id="chats-agent" value={agent} onChange={(e) => onAgent(e.target.value)} className={cx(FIELD, 'max-w-[220px]')} data-testid="chats-agent">
                {agents.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <div role="group" aria-label={t('shell.chats.scope', 'Show')} className="flex flex-wrap gap-2">
                <FilterChip label={t('shell.chats.scope_all', 'All')} selected={scope === 'all'} onChange={() => onScope('all')} />
                <FilterChip label={t('shell.chats.private', 'Private')} selected={scope === 'private'} onChange={(on) => onScope(on ? 'private' : 'all')} />
                <FilterChip label={t('shell.chats.scope_projects', 'In projects')} selected={scope === 'projects'} onChange={(on) => onScope(on ? 'projects' : 'all')} />
            </div>
        </>
    );
}

/**
 * The agent filter lives in the address (/app/chats?agent=<id>, or ?agent=bee),
 * so "Chats with this agent" in an agent chat can link here and Back returns.
 */
function useAgentFilter(): [string, (next: string) => void] {
    const { pathname, search } = useLocation();
    const agent = new URLSearchParams(search).get('agent') || ALL_AGENTS;
    const setAgent = (next: string) => {
        const q = new URLSearchParams(search);
        if (next === ALL_AGENTS) q.delete('agent'); else q.set('agent', next);
        const qs = q.toString();
        navigate(`${pathname}${qs ? `?${qs}` : ''}`, { replace: true });
    };
    return [agent, setAgent];
}

/**
 * Chats (proposal 3.1): a Library of every chat with Bee and with agents,
 * private and in projects, grouped by date, with a filter (title or agent
 * name), an agent choice and the scope chips. The sidebar lists only the
 * eight most recent; "All chats" there opens this page. Every row has the
 * sidebar row's menu: pin, rename, labels, move to and share with a project.
 */
export default function ChatsPage({ chats, agents, projects, onOpen, onDelete, onPin, onNewChat, rowHandlers = {} }: ChatsPageProps) {
    const { t } = useTranslation();
    const fmt = useLocaleFormat();
    const [text, setText] = useState('');
    const [scope, setScope] = useState<Scope>('all');
    const [agent, setAgent] = useAgentFilter();
    const [deleting, setDeleting] = useState<ChatRow | null>(null);
    const shown = useMemo(() => filterChats(chats, { text, scope, agent }, agents, t), [chats, text, scope, agent, agents, t]);
    const options = useMemo(() => agentOptions(chats, agents, agent, t), [chats, agents, agent, t]);
    const groups = groupConversationsByDate(shown, t);
    const labels = rowHandlers.conversationLabels ?? [];
    const header = (
        <PageHeader
            title={t('shell.places.chats', 'Chats')}
            primary={chats.length > 0 ? <Button variant="primary" icon={PenLine} onClick={onNewChat} data-testid="chats-new-chat">{t('shell.new_chat', 'New chat')}</Button> : null}
        />
    );
    const meta = (c: ChatRow) => [homeOf(c, projects, t), agentNameOf(c, agents), fmt.relative(c.updated_at || c.created_at)].filter(Boolean).join(' · ');
    return (
        <LibraryPage
            header={header}
            className="h-full"
            toolbar={chats.length > 0 ? <ChatsToolbar text={text} onText={setText} scope={scope} onScope={setScope} agent={agent} agents={options} onAgent={setAgent} /> : null}
        >
            <div data-testid="chats-page">
                {chats.length === 0 && (
                    <EmptyState
                        icon={MessagesSquare}
                        message={t('shell.chats.empty', 'Your chats with Bee are kept here, private ones and those in your projects.')}
                        action={<Button variant="primary" icon={PenLine} onClick={onNewChat}>{t('shell.new_chat', 'New chat')}</Button>}
                    />
                )}
                {chats.length > 0 && shown.length === 0 && (
                    <p className={cx('m-0 py-8 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('shell.chats.no_match', 'No chats match this filter.')}</p>
                )}
                {groups.map(group => (
                    <section key={group.label} aria-label={group.label} className="mb-6">
                        <h2 className="m-0 mb-1 px-3 text-[length:var(--ui-text-md)] font-semibold text-[var(--ui-text)]">{group.label}</h2>
                        {group.items.map(c => {
                            const row = c as ChatRow;
                            return (
                                <ListRow
                                    key={row.id}
                                    icon={row.project_id ? Users : MessageSquare}
                                    title={displayChatTitle(row.title, t)}
                                    meta={meta(row)}
                                    trailing={labels.length > 0 ? <LabelChips chat={row} labels={labels} /> : undefined}
                                    onOpen={() => { onOpen(row); }}
                                    menu={<ChatRowMenu chat={row} projects={projects} handlers={rowHandlers} onPin={onPin} onDelete={() => setDeleting(row)} />}
                                />
                            );
                        })}
                    </section>
                ))}
            </div>
            {deleting && (
                <DeleteConversationDialog
                    open
                    conversationId={deleting.id}
                    onCancel={() => setDeleting(null)}
                    onDelete={async () => {
                        const result = await onDelete(deleting);
                        if (result !== false) setDeleting(null);
                        return result;
                    }}
                />
            )}
        </LibraryPage>
    );
}
