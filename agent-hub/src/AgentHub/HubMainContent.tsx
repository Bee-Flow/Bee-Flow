import type { QueryClient } from '@tanstack/react-query';
import type { AppUserLike } from '../components/projects/workspace/types';
import { renderHubChat, type HubChatContentProps } from './HubChatContent';
import {
    AdminDashboard, AdvancedSettings, AgentMarketplace, AgentStudio, CoworkPage, DocumentsPage,
    MeetingsPage, PublicFormPage, SkillsPanel, SkillStore, Studio,
} from './hubLazySlots';
import type { MarketCategory } from '../components/agents/AgentMarketplace.types';
import type { Project } from '../api/queries/projects';
import ProjectsView, { type ProjectsRoute } from './ProjectsView';
import AgentsPage from '../pages/agents/AgentsPage';
import { toolboxSlot } from './toolboxSlots';
import { studioRouteProps, type StudioRoute } from './studioRouteProps';
import { buildsAgents } from '@/utils/agentRights';
import NotAvailable from '@/components/shared/NotAvailable';
import NotFoundPage from '@/pages/NotFoundPage';
import PhoneTopBar from '@/components/shell/phone/PhoneTopBar';
import SearchResultsPage from '@/components/search/SearchResultsPage';
import type { ToolboxSearchAccess } from '@/components/shell/useToolboxSearch';
import ErrorBoundary from '@/components/shell/ErrorBoundary';

type Translate = (key: string, fallback?: string) => string;
type Fn = (...args: any[]) => any;
type User = (AppUserLike & { permissions?: string[] | null; [key: string]: any }) | null;

/** What AgentHub's main column is fed. Most of it is passed straight through
 *  to the slot that renders; AgentHub owns all of the state. */
export interface HubMainContentProps {
    // Which slot wins (top to bottom, see the ternary below).
    showSettings: boolean;
    showStudio: boolean;
    showAgentDesigner: boolean;
    showAgentWizard: boolean;
    currentPage: string;
    showSkillsPanel: boolean;
    showMarketplace: boolean;
    showProjectsStore: boolean;
    // Shared.
    user: User;
    t: Translate;
    isMobile: boolean;
    onNavigate: (page: string, options?: { replace?: boolean }) => void;
    hasPermission: (perm: string) => boolean;
    // Settings / Studio / agent editor.
    onLogout?: Fn;
    onUpdateUser?: Fn;
    onCloseSettings?: Fn;
    studioRoute: StudioRoute;
    onCloseStudio?: Fn;
    modelTiers: Record<string, unknown>;
    setStudioFullscreen: (on: boolean) => void;
    initialDesignerAgentId: string | null;
    onCloseAgentDesigner?: Fn;
    onCloseAgentWizard?: Fn;
    // Top-level pages.
    initialCoworkId: string | null;
    initialDocumentId: string | null;
    initialMeetingId: string | null;
    /** Meetings' gate (authedApp/meetingsAccess), the same as its sidebar row. */
    meetingsAllowed: boolean;
    formViewToken: string | null;
    /** The address under /app/admin (the admin dashboard's page and tab); null off the dashboard. */
    adminPath?: { seg1?: string; seg2?: string; seg3?: string } | null;
    canUseWebpagesSide: boolean;
    /** Which Toolbox kinds the search may find for this person (components/shell/useToolboxSearch). */
    toolboxSearch?: ToolboxSearchAccess | null;
    // Skills panel / marketplace.
    onCloseSkillsPanel?: Fn;
    activeSkillIds: string[];
    handleToggleSkill: Fn;
    agents: any[];
    favorites: string[];
    agentCategories: MarketCategory[];
    handleToggleFavorite: Fn;
    handleSelectAgent: Fn;
    setShowMarketplace: (open: boolean) => void;
    handleUnpublishAgent: Fn;
    // Projects.
    activeProjectId: string | null;
    initialProjectRoute: (ProjectsRoute & { projectId?: string | null }) | null;
    projects: Project[];
    projectsQuery: { isPending: boolean; isError: boolean };
    projectsEnabled: boolean;
    goToProject: Fn;
    closeProjects: () => void;
    queryClient: QueryClient;
    activeProject: { id: string } | null;
    setActiveProject: Fn;
    openProjectThread: Fn;
    startProjectChat: Fn;
    notebooksEnabled: boolean;
    /** Opens one of the member's own chats (the search result page). */
    handleSearchResultSelect?: Fn;
    /** Everything the chat slot (agent chat, direct chat, welcome) needs. */
    chat: HubChatContentProps;
}

// Plain render functions rather than components: the element tree stays the
// one AgentHub rendered inline (each slot directly in the main column), so
// nothing remounts that did not before.

/** Shown in place of the agent editor to someone without an agent right (create_agents or manage_agents). */
function noEditorAccess({ t, onNavigate }: HubMainContentProps) {
    return (
        <div className="flex flex-col items-center justify-center h-full gap-3 p-8 text-center">
            <p className="text-base font-semibold text-[var(--text-primary)]">{t('app.agent_hub_no_editor_access_title', 'No access to the Agent Editor')}</p>
            <p className="text-sm max-w-md text-[var(--text-muted)]">{t('app.agent_hub_no_editor_access_body', "You don't have permission to edit agents. Contact an administrator if you need access.")}</p>
            <button onClick={() => onNavigate('agents')} className="px-3 py-1.5 rounded-md text-sm font-medium [background:var(--accent-primary)] [color:white]!">{t('agent_studio.header.back_to_agents', 'Back to Agents')}</button>
        </div>
    );
}

function studioSlot({ studioRoute, onCloseStudio, modelTiers, setStudioFullscreen, hasPermission }: HubMainContentProps) {
    return (
        /* Unified Studio: Agents / Skills / AI Tasks under one shell. */
        <Studio
            section={studioRoute.section}
            {...studioRouteProps(studioRoute)}
            onClose={onCloseStudio}
            modelTiers={modelTiers}
            onEditingChange={setStudioFullscreen}
            hasPermission={hasPermission}
        />
    );
}

function meetingsSlot({ user, t, initialMeetingId, meetingsAllowed, onNavigate }: HubMainContentProps) {
    if (!meetingsAllowed) {
        return <NotAvailable feature={t('sidebar.meetings', 'Meetings')} onBack={() => onNavigate?.('agents')} />;
    }
    // The page writes the selected meeting into the address; every name it
    // uses for that (including its Studio form) resolves to /app/meetings.
    return <MeetingsPage user={user} initialMeetingId={initialMeetingId} onNavigate={onNavigate} />;
}

/**
 * The admin dashboard (/app/admin/...), in the main column like Settings and Studio; its menu goes into the sidebar's
 * panel (shell/sidebar/AdminMenuSlot). Its own boundary: a failure in a panel leaves the sidebar standing. A phone
 * does not get it: MobileRouteGuard sends it home.
 */
function adminSlot({ user, adminPath, onNavigate, isMobile }: HubMainContentProps) {
    if (isMobile) return null;
    return (
        <ErrorBoundary label="admin">
            <AdminDashboard user={user as never} onBack={() => onNavigate('agents')} adminPath={adminPath ?? {}} onNavigate={onNavigate} />
        </ErrorBoundary>
    );
}

/** "See all results" of the search (/app/search): opens each result with the hub's own openers. */
function searchSlot({ t, agents, handleSelectAgent, openProjectThread, handleSearchResultSelect, onNavigate, toolboxSearch }: HubMainContentProps) {
    return (
        <PhoneTopBar title={t('find.page.title', 'Search results')}>
            <SearchResultsPage onSelectResult={handleSearchResultSelect} agents={agents} onSelectAgent={handleSelectAgent}
                onOpenThread={openProjectThread} onNavigate={onNavigate} toolbox={toolboxSearch} />
        </PhoneTopBar>
    );
}

function agentDesignerSlot(props: HubMainContentProps) {
    const { user, initialDesignerAgentId, onCloseAgentDesigner, onNavigate, hasPermission } = props;
    /* Unified Agent Studio: list + wizard split layout. Replaces the
       legacy AgentDesigner as the primary editor. The legacy form
       (advanced settings: guardrails, embed, bubble widget, sharing)
       is still reachable via "Advanced" inside the studio. */
    /* Gate the whole editor on manage_agents — the server 403s on
       /agents/all, so a user without the permission reaching here
       (via the marketplace pencil or a direct URL) just saw a broken
       load-error/retry loop (BFSF-181). Block the mount instead. */
    return buildsAgents(props.hasPermission) ? (
        <AgentStudio
            user={user}
            initialAgentId={initialDesignerAgentId}
            onClose={onCloseAgentDesigner}
            onNavigate={onNavigate}
            hasPermission={hasPermission}
        />
    ) : noEditorAccess(props);
}

function agentWizardSlot(props: HubMainContentProps) {
    const { user, onCloseAgentWizard, onNavigate, hasPermission } = props;
    /* /app/agent-wizard kept as a deep link — same studio, opens in
       wizard (chat) mode for fresh creation. `startInWizard` is what
       keeps that promise since the studio's idle state became the
       card grid (A5); without it this link would land on the
       overview and the deep link would silently mean something else. */
    /* SAME GATE as the door above (BFSF-181). It was missing here, and since A5 the overview has a "Back
       to Agents" button: a user without manage_agents landed full-screen on a grid whose /agents/all
       returns 403 — only an error banner, no action at all. Not a data leak (the server refuses), but
       precisely the broken state that BFSF-181 closed at the other door. */
    return buildsAgents(props.hasPermission) ? (
        <AgentStudio
            user={user}
            initialAgentId={null}
            startInWizard
            onClose={onCloseAgentWizard}
            onNavigate={onNavigate}
            hasPermission={hasPermission}
        />
    ) : noEditorAccess(props);
}

function marketplaceSlot(props: HubMainContentProps) {
    const {
        agents, favorites, agentCategories, handleToggleFavorite, handleSelectAgent, setShowMarketplace,
        handleUnpublishAgent, isMobile, user, onNavigate,
    } = props;
    /* Only expose the edit affordance to users who can actually manage
       agents — ownership alone used to reveal the pencil, routing the user
       into a studio that 403s (BFSF-181). Hidden on mobile entirely: phones
       are view/chat-only, the agent editor route is blocked there. */
    const onEditAgent = (!isMobile && buildsAgents(props.hasPermission))
        ? (agent?: { id: string } | null) => { setShowMarketplace(false); onNavigate(agent ? `agentDesigner:${agent.id}` : 'agentDesigner'); }
        : undefined;
    /* The Agents page (/app/agents): a page in the shell with the Agent store
       and the Skill store as its two tabs. Opening a skill goes to Studio →
       Skills, which phones do not offer, so on mobile the store only shows. */
    return (
        <AgentsPage
            // "New agent" starts a new agent (the wizard), not the list of agents.
            onNewAgent={onEditAgent ? () => { setShowMarketplace(false); onNavigate('agentWizard'); } : null}
            agents={(
                <AgentMarketplace
                    agents={agents}
                    favorites={favorites}
                    categories={agentCategories}
                    onToggleFavorite={handleToggleFavorite}
                    onSelect={handleSelectAgent}
                    onUnpublish={handleUnpublishAgent}
                    onEditAgent={onEditAgent}
                    user={user}
                />
            )}
            skills={(
                <SkillStore
                    user={user}
                    onNavigate={isMobile ? null : (to: string) => { setShowMarketplace(false); onNavigate(to); }}
                />
            )}
        />
    );
}

function projectsSlot(props: HubMainContentProps) {
    const {
        activeProjectId, initialProjectRoute, projects, projectsQuery, projectsEnabled, t, user, goToProject,
        closeProjects, queryClient, activeProject, setActiveProject, openProjectThread, onNavigate,
        startProjectChat, notebooksEnabled,
    } = props;
    return (
        /* Projects — the list at /app/projects, one workspace at
           /app/projects/:id[/:tab[/:sub]], the create form at
           /app/projects/new. */
        <ProjectsView
            route={{
                projectId: activeProjectId,
                tab: initialProjectRoute?.projectId === activeProjectId ? (initialProjectRoute?.tab || null) : null,
                sub: initialProjectRoute?.projectId === activeProjectId ? (initialProjectRoute?.sub || null) : null,
            }}
            projects={projects}
            loading={projectsQuery.isPending && projectsEnabled}
            error={projectsQuery.isError ? t('sidebar.projects_load_failed', 'Could not load your projects.') : null}
            user={user}
            onGoToProject={goToProject}
            onClose={closeProjects}
            onSaved={() => queryClient.invalidateQueries({ queryKey: ['projects', 'list'] })}
            onDeleted={(id: string) => {
                if (activeProject?.id === id) setActiveProject(null);
                goToProject(null);
            }}
            onOpenThread={openProjectThread}
            onNavigate={onNavigate}
            onStartChat={startProjectChat}
            notebooksEnabled={notebooksEnabled}
        />
    );
}

/**
 * AgentHub's main column: ONE slot, picked by a single ternary whose order is
 * behaviour. Settings outranks Studio, Studio the agent editor, and so on;
 * the `currentPage` branches sit ABOVE the overlay branches, which is why
 * they are listed in PAGES_ABOVE_OVERLAYS (hubOverlays.ts, BFSF-267, pinned
 * by AgentHub.overlayOrder.test.js).
 */
export default function HubMainContent(props: HubMainContentProps) {
    const { showSettings, currentPage, onLogout, onUpdateUser, onCloseSettings } = props;
    return showSettings ? (
        /* Settings rendered inline in conversation area — Open WebUI style */
        <AdvancedSettings onBack={null} onLogout={onLogout} onUpdateUser={onUpdateUser} onClose={onCloseSettings} />
    ) : currentPage === 'admin' ? (
        adminSlot(props)
    ) : (
        pagesSlot(props)
    );
}

/** Under Settings and the admin dashboard: Studio, the agent editor, the pages, then the overlays and the chat. */
function pagesSlot(props: HubMainContentProps) {
    const {
        showStudio, showAgentDesigner, showAgentWizard, currentPage,
        showSkillsPanel,
        user, t, isMobile, onNavigate,
        initialCoworkId, initialDocumentId, formViewToken, canUseWebpagesSide,
        onCloseSkillsPanel, activeSkillIds, handleToggleSkill, agents,
    } = props;
    return showStudio ? (
        // On a phone Studio is only its Approvals slice (MOBILE_ALLOWED_PAGES).
        <PhoneTopBar title={t('sidebar.approvals', 'Approvals')}>{studioSlot(props)}</PhoneTopBar>
    ) : showAgentDesigner ? (
        agentDesignerSlot(props)
    ) : showAgentWizard ? (
        agentWizardSlot(props)
    ) : currentPage === 'notFound' ? (
        <NotFoundPage onNavigate={onNavigate} />
    ) : currentPage === 'search' ? (
        searchSlot(props)
    ) : currentPage === 'cowork' ? (
        /* Cowork (/app/cowork[/:id]) — the front door for prompt
           automation and the only place it lives. Same inline slot
           as Notebooks/Settings so the sidebar stays put. Driven
           straight off currentPage: navigateToPage already clears
           every overlay flag for a top-level page, so there's no
           separate `showCowork` boolean to keep in sync. */
        <PhoneTopBar title={t('sidebar.cowork', 'Cowork')}>
            <CoworkPage user={user} isMobile={isMobile} initialCoworkId={initialCoworkId} onNavigate={onNavigate} />
        </PhoneTopBar>
    ) : currentPage === 'documents' ? (
        <PhoneTopBar title={t('documents.title', 'Documents')}>
            <DocumentsPage
                mode="workspace"
                user={user}
                initialDocumentId={initialDocumentId}
                onDocumentChange={(id: string | null, search = '') => onNavigate(id ? `documents/${id}` : `documents${search}`)}
            />
        </PhoneTopBar>
    ) : currentPage === 'meetings' ? (
        meetingsSlot(props)
    ) : currentPage === 'toolbox' ? (
        /* The Toolbox (/app/toolbox): its first tab for this person. */
        toolboxSlot(props, 'landing')
    ) : currentPage === 'apps' ? (
        toolboxSlot(props, 'apps')
    ) : currentPage === 'forms' ? (
        toolboxSlot(props, 'forms')
    ) : currentPage === 'webpages' ? (
        toolboxSlot(props, 'webpages')
    ) : currentPage === 'formView' ? (
        <PhoneTopBar title={t('sidebar.forms', 'Forms')}>
        <div className="h-full overflow-y-auto custom-scrollbar px-4 py-8">
            <div className="mx-auto w-full max-w-xl">
                {/* This slot only ever renders inside the authenticated
                    workspace (App.jsx redirects /f/<token> here before
                    the page mounts), so `user` being set IS "signed in".
                    Gates the closing page's server-side result actions
                    (Word/PDF, Notebook, Webpage) — see the props' own
                    doc comment in PublicFormPage. */}
                <PublicFormPage token={formViewToken} authenticated={!!user} webpagesEnabled={canUseWebpagesSide} />
            </div>
        </div>
        </PhoneTopBar>
    ) : showSkillsPanel ? (
        /* Skills panel rendered inline in conversation area */
        <PhoneTopBar title={t('sidebar.skills', 'Skills')}>
            <SkillsPanel
                user={user}
                onClose={onCloseSkillsPanel}
                activeSkillIds={activeSkillIds}
                onToggleSkill={handleToggleSkill}
                agents={agents}
            />
        </PhoneTopBar>
    ) : (
        storesOrChatSlot(props)
    );
}

/** Under the skills panel: the Agents page, the projects, or else the chat. */
function storesOrChatSlot(props: HubMainContentProps) {
    if (props.showMarketplace) return marketplaceSlot(props);
    if (props.showProjectsStore) return projectsSlot(props);
    return renderHubChat(props.chat);
}
