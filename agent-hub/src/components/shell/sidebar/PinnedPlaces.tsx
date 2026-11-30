// What the sidebar's Pinned section holds besides chats (LOSS-AUDIT 2.3, 2.5):
// the projects this person pinned (one click into the project) and their
// favourite (hearted) agents (one click to a new chat with the agent). Each row
// is a compact 32 px row with a hover action that takes it out again. On the
// collapsed rail the same places are icons with a tooltip.
import { Bot, FolderOpen, HeartOff, PinOff } from 'lucide-react';
import type React from 'react';
import type { Project } from '@/api/queries/projects';
import { projectIcon } from '@/components/projects/workspace/projectVisuals';
import type { TranslateFn } from '@/hooks/useTranslation';
import { DEFAULT_AGENT_EMOJI, isImageAvatar, pickAgentAvatar, resolveAvatarSrc } from '@/utils/agentAvatar';
import type { SidebarAgent } from './sidebarConversations';
import { ROW, ROW_ACTIVE, ROW_IDLE } from './sidebarTokens';


export interface PinnedPlacesData {
    projects: Project[];
    agents: SidebarAgent[];
}

/** The pinned projects (in pin order, only those this person can open) and the favourite agents (in favourite order). */
export function pinnedPlacesOf(pinIds: readonly string[], projects: readonly Project[], favorites: readonly string[], agents: readonly SidebarAgent[]): PinnedPlacesData {
    const byId = new Map(projects.map(p => [p.id, p]));
    const agentById = new Map(agents.map(a => [a.id, a]));
    return {
        projects: pinIds.map(id => byId.get(id)).filter((p): p is Project => !!p),
        agents: favorites.map(id => agentById.get(id)).filter((a): a is SidebarAgent => !!a),
    };
}

export interface PinnedPlacesProps extends PinnedPlacesData {
    t: TranslateFn;
    activeProjectId?: string | null;
    activeAgentId?: string | null;
    onOpenProject: (project: Project) => void;
    onUnpinProject: (project: Project) => void;
    onOpenAgent: (agent: SidebarAgent) => void;
    onUnfavoriteAgent?: ((agentId: string) => void) | null;
}

function AgentGlyph({ agent, size }: { agent: SidebarAgent; size: string }) {
    const av = pickAgentAvatar(agent);
    return (
        <span aria-hidden="true" className={`${size} shrink-0 overflow-hidden rounded-[var(--ui-radius-sm)] flex items-center justify-center text-[13px] leading-none bg-[var(--ui-bg-subtle)]`}>
            {isImageAvatar(av) ? <img src={resolveAvatarSrc(av)} alt="" loading="lazy" className="h-full w-full object-cover" /> : (av || agent.name?.[0]?.toUpperCase() || DEFAULT_AGENT_EMOJI)}
        </span>
    );
}

interface RowProps {
    testId: string;
    active: boolean;
    label: string;
    glyph: React.ReactNode;
    onOpen: () => void;
    /** What it is (a project, an agent): a quiet icon at the end of the row, the same one as its place in the menu. */
    kind: { label: string; icon: React.ComponentType<{ className?: string }> };
    action: { label: string; icon: React.ComponentType<{ className?: string }>; onClick: () => void } | null;
}

function PinnedRow({ testId, active, label, glyph, onOpen, kind, action }: RowProps) {
    const ActionIcon = action?.icon;
    const KindIcon = kind.icon;
    return (
        <div className={`group ${ROW} ${active ? ROW_ACTIVE : ROW_IDLE} pr-1`} data-testid={testId}>
            <button
                type="button"
                onClick={onOpen}
                aria-current={active ? 'page' : undefined}
                className={`flex min-w-0 flex-1 items-center gap-2 text-left text-[length:var(--ui-text-md)] text-[var(--ui-text)] ${active ? 'font-medium' : ''} after:absolute after:inset-0 after:content-[''] focus-visible:outline-none`}
            >
                {glyph}
                <span className="truncate">{label}</span>
                <span className="sr-only">, {kind.label}</span>
            </button>
            {/* The kind and the action share one place: the kind at rest, the action when the row is pointed at or focused. */}
            <span className="relative z-10 grid shrink-0 place-items-center">
                <span title={kind.label} data-testid={`${testId}-kind`}
                    className={`col-start-1 row-start-1 p-1 text-[var(--ui-text-subtle)] transition-opacity ${action ? 'group-focus-within:opacity-0 group-hover:opacity-0 pointer-coarse:opacity-0' : ''}`}>
                    <KindIcon className="h-3.5 w-3.5" />
                </span>
                {action && ActionIcon && (
                    <button
                        type="button"
                        onClick={action.onClick}
                        aria-label={action.label}
                        title={action.label}
                        className="col-start-1 row-start-1 rounded-[var(--ui-radius-sm)] p-1 text-[var(--ui-text-subtle)] opacity-0 transition-opacity hover:text-[var(--ui-text)] focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                    >
                        <ActionIcon className="h-3.5 w-3.5" />
                    </button>
                )}
            </span>
        </div>
    );
}

/** The project and agent rows at the top of Pinned (the open sidebar). */
export default function PinnedPlaces({ t, projects, agents, activeProjectId, activeAgentId, onOpenProject, onUnpinProject, onOpenAgent, onUnfavoriteAgent }: PinnedPlacesProps) {
    return (
        <>
            {projects.map(p => (
                <PinnedRow
                    key={`project-${p.id}`}
                    testId={`pinned-project-${p.id}`}
                    active={activeProjectId === p.id}
                    label={p.name}
                    glyph={<span aria-hidden="true" className="w-5 shrink-0 text-center text-[13px] leading-none">{projectIcon(p.icon)}</span>}
                    onOpen={() => onOpenProject(p)}
                    kind={{ label: t('shell.pinned_kind_project', 'Project'), icon: FolderOpen }}
                    action={{ label: t('shell.pinned_unpin_project', 'Unpin {name}', { name: p.name }), icon: PinOff, onClick: () => onUnpinProject(p) }}
                />
            ))}
            {agents.map(a => (
                <PinnedRow
                    key={`agent-${a.id}`}
                    testId={`pinned-agent-${a.id}`}
                    active={activeAgentId === a.id}
                    label={a.name || t('shell.chats.agent_unknown', 'Agent')}
                    glyph={<AgentGlyph agent={a} size="h-5 w-5" />}
                    onOpen={() => onOpenAgent(a)}
                    kind={{ label: t('shell.pinned_kind_agent', 'Agent'), icon: Bot }}
                    action={onUnfavoriteAgent ? { label: t('shell.pinned_unfavourite', 'Remove {name} from favourite agents', { name: a.name || '' }), icon: HeartOff, onClick: () => onUnfavoriteAgent(a.id) } : null}
                />
            ))}
        </>
    );
}
