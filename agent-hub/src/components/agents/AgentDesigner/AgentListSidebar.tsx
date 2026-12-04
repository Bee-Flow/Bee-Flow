// The Agent Designer's left column: the agents, with create / duplicate /
// delete. Split out of AgentDesigner/index.jsx without a change in behaviour.
import { Copy, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { isImageAvatar, resolveAvatarSrc, pickAgentAvatar } from '@/utils/agentAvatar';
import Spinner from '@/components/shared/Spinner';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { ROW_ACTIONS, ROW_TARGET } from '../rowTarget';

export interface DesignerAgent {
    id: string;
    name?: string;
    owner_id?: string;
    is_published?: boolean;
    avatar?: string | null;
    /** The agent's organisation (GET /agents/all); null for an agent without one. */
    organizationName?: string | null;
    [key: string]: unknown;
}

export interface DesignerUser { id?: string; orgRole?: string | null; [key: string]: unknown }

export interface AgentListSidebarProps {
    agents: DesignerAgent[];
    selectedAgentId?: string;
    loading: boolean;
    systemMode: boolean;
    /** The list spans organisations (all organisations in the admin dashboard): each row names its organisation. */
    showOrgNames?: boolean;
    /** Name the list above it ("Agents"); off where the page frame already does. Default true. */
    showTitle?: boolean;
    canManage: boolean;
    user: DesignerUser | null;
    onSelect: (agent: DesignerAgent) => void;
    onCreate: () => void;
    onDuplicate: (agent: DesignerAgent) => void;
    onDelete: (id: string) => void;
}

/** "Create with AI" goes to the wizard through the app's own history + popstate path. */
function openWizard() {
    window.history.pushState({ page: 'agentWizard' }, '', '/app/agent-wizard');
    window.dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * The list pane, in the dialect of the member GUI's list panes: a toolbar row
 * (the list's name where no page frame names it, and the two ways to start an
 * agent), then the rows. An empty list says so in one quiet line: the one
 * primary "Create new agent" is the designer's empty state beside it.
 */
export default function AgentListSidebar(p: AgentListSidebarProps) {
    const { t } = useTranslation();
    const canCreate = !p.systemMode && p.canManage;
    const showTitle = p.showTitle ?? true;
    let body;
    if (p.loading) {
        body = (
            <div className="flex justify-center p-8">
                <Spinner size="sm" label={t('common.loading', 'Loading...')} />
            </div>
        );
    } else if (p.agents.length === 0) {
        body = (
            <p className={cx('m-0 px-2 py-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('agent_studio.agent_designer_no_agents_found', 'No agents found')}
            </p>
        );
    } else {
        body = p.agents.map((agent) => <AgentRow key={agent.id} agent={agent} p={p} />);
    }
    return (
        <div className="flex max-h-56 w-full flex-shrink-0 flex-col border-b border-[var(--ui-border)] bg-[var(--ui-bg-surface)] md:max-h-none md:w-64 md:border-b-0 md:border-r">
            {(showTitle || canCreate) && (
                <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--ui-border)] px-3">
                    {showTitle && (
                        <h2 className={cx('m-0 min-w-0 flex-1 truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                            {p.systemMode ? t('admin.agents_system', 'System agents') : t('admin.tab_agents', 'Agents')}
                        </h2>
                    )}
                    {canCreate && (
                        <div className="ml-auto flex items-center gap-1">
                            <Button variant="ghost" size="sm" icon={Sparkles} onClick={openWizard}>
                                {t('agent_studio.agent_designer_create_with_ai', 'Create with AI')}
                            </Button>
                            <IconButton
                                icon={Plus}
                                size="sm"
                                onClick={p.onCreate}
                                label={t('agent_studio.agent_designer_create_new_agent_empty', 'Create new agent (empty)')}
                            />
                        </div>
                    )}
                </div>
            )}

            <div className="custom-scrollbar flex flex-1 flex-col gap-0.5 overflow-y-auto p-2">
                {body}
            </div>
        </div>
    );
}

/** The agent's avatar: an image, or the emoji (or the first letter) on a quiet tile. */
function AgentAvatar({ agent }: { agent: DesignerAgent }) {
    const av = pickAgentAvatar(agent);
    return (
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] text-base">
            {isImageAvatar(av) ? (
                <img src={resolveAvatarSrc(av) as string} alt="" className="size-full object-cover" />
            ) : (
                av || agent.name?.[0]?.toUpperCase()
            )}
        </span>
    );
}

/**
 * One agent, drawn as ui/ListRow draws a row: the name is the real button and
 * stretches over the row, the organisation (when the list spans several) is
 * the meta line, and duplicate / delete appear on hover or focus.
 */
function AgentRow({ agent, p }: { agent: DesignerAgent; p: AgentListSidebarProps }) {
    const { t } = useTranslation();
    const sel = p.selectedAgentId === agent.id;
    // An agent editor may not copy or delete someone else's unpublished agent.
    const locked = Boolean(p.user?.orgRole === 'agent_editor' && agent.owner_id !== p.user?.id && !agent.is_published);
    const showOrgName = !!p.showOrgNames;
    return (
        <div
            data-agent-row={agent.id}
            className={cx(
                'group relative flex items-center gap-3 rounded-[var(--ui-radius-md)] px-2 transition-colors',
                showOrgName ? 'min-h-[var(--ui-height-row-2)]' : 'min-h-[var(--ui-height-row)]',
                sel ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]',
            )}
        >
            <AgentAvatar agent={agent} />
            <div className="flex min-w-0 flex-1 flex-col py-2">
                <button type="button" onClick={() => p.onSelect(agent)} aria-current={sel ? 'true' : undefined} className={ROW_TARGET}>
                    {agent.name}
                </button>
                {showOrgName && (
                    <span className={cx('truncate text-[var(--ui-text-subtle)]', TEXT_XS)} data-testid="agent-row-org">
                        {agent.organizationName || t('admin.sec_people_no_org', 'No organisation')}
                    </span>
                )}
            </div>
            {!p.systemMode && p.canManage && (
                <div className={ROW_ACTIONS}>
                    <IconButton
                        icon={Copy}
                        size="sm"
                        onClick={() => p.onDuplicate(agent)}
                        label={t('agent_studio.agent_designer_duplicate_agent', 'Duplicate agent')}
                        disabled={locked}
                    />
                    <IconButton
                        icon={Trash2}
                        size="sm"
                        onClick={() => p.onDelete(agent.id)}
                        label={t('agent_studio.agent_designer_delete_agent', 'Delete agent')}
                        disabled={locked}
                    />
                </div>
            )}
        </div>
    );
}
