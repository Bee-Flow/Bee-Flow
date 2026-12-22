import { useQueryClient } from '@tanstack/react-query';
import { useState, useEffect, useCallback, Suspense } from 'react';
import ChatSidePanels from './AgentHub/ChatSidePanels';
import { AgentDesignerPanel, LazyFallback, MemoryPanel, preloadPlacePages } from './AgentHub/hubLazySlots';
import { ProjectsHome } from './AgentHub/ProjectsView';
import HubMainContent from './AgentHub/HubMainContent';
import { createHubNavigation } from './AgentHub/hubNavigation';
import { createCloseAllOverlays } from './AgentHub/hubOverlays';
import { updateAgentUrl, updateDirectChatUrl } from './AgentHub/hubUrl';
import { useCollapseForRail, useRememberedSidebar } from './AgentHub/sidebarMemory';
import useAgentCatalog from './AgentHub/useAgentCatalog';
import useAgentFavorites from './AgentHub/useAgentFavorites';
import useAgentHubActions from './AgentHub/useAgentHubActions';
import useAgentHubData from './AgentHub/useAgentHubData';
import useComposerMode from './AgentHub/useComposerMode';
import useConversationLists from './AgentHub/useConversationLists';
import useConversationMeta from './AgentHub/useConversationMeta';
import useDirectChatEvents from './AgentHub/useDirectChatEvents';
import useHubKnowledgeBases from './AgentHub/useHubKnowledgeBases';
import useHubOverlays from './AgentHub/useHubOverlays';
import useHubPrefs from './AgentHub/useHubPrefs';
import { useRememberLastChat } from './AgentHub/useHubStartup';
import useProjectChatStart from './AgentHub/useProjectChatStart';
import useSidePanelState from './AgentHub/useSidePanelState';
import { useSideFileInChat } from './AgentHub/sideFileTurn';
import { useDropUntouchedFileChats } from './AgentHub/untouchedFileChats';
import { useProjectsQuery, type Project } from './api/queries/projects';
import useHandedDocumentProject from './AgentHub/useHandedDocumentProject';
import { canOpenMeetings } from './authedApp/meetingsAccess';
import { useLicenseContext } from './components/licensing/LicenseContext';
import { ProjectLiveProvider } from './components/projects/workspace/ProjectLiveContext';
import useConfirm from './components/shared/useConfirm';
import SearchOverlay from './components/shell/SearchOverlay';
import Sidebar from './components/shell/Sidebar';
import { AdminMenuSlotProvider } from './components/shell/sidebar/AdminMenuSlot';
import { useTranslation } from './hooks/useTranslation';
import { useWorkFocused } from './hooks/useWorkFocus';
import { useViewport } from './hooks/useViewport';
import { rememberStudioItem } from './utils/studioRecents';
import { whenMayNavigate } from './utils/unsavedNavigation';
import type { AgentLike, IdRef } from './AgentHub/useAgentHubData';
import type { SessionSkill } from './components/skills/sessionSkillState';
import type { AgentHubProps } from './AgentHub.types';
import { logger } from './utils/logger';
import { PhoneMenuContext } from './components/shell/phone/phoneMenuContext';
import { sidebarConversations } from './components/shell/sidebar/sidebarConversations';
import { ShellSearchContext } from './ui/shellChrome';
import { MAIN_ID, SkipLink } from './ui/SkipLink';
import { useHubPageTitle } from './authedApp/pageTitle';
import { useSearchPlaces } from './components/shell/useSearchPlaces';
import { useToolboxSearchAccess } from './components/shell/useToolboxSearch';
import { useRestoredQuestion } from './AgentHub/useRestoredQuestion';
import { readRetiredTier } from './utils/retiredTiers';

declare global {
    interface Window {
        __beeflowSimpleMode?: boolean;
    }
}

// The lazy slots (admin / studio / notebooks / marketplaces) and their shared
// Suspense fallback live in AgentHub/hubLazySlots.tsx; the main-content slot
// and its order in AgentHub/HubMainContent.tsx; the pages that outrank the
// overlays (PAGES_ABOVE_OVERLAYS, BFSF-267) in AgentHub/hubOverlays.ts.

// One stable empty list, so a hub without projects does not hand the sidebar
// a new array on every render.
const NO_PROJECTS: never[] = [];

const AgentHub = ({
    onNavigate, user, onUpdateUser, onLogout, currentPage,
    initialAgentId = null, initialConversationId = null, initialDirectConvId = null,
    showSettings = false, onCloseSettings,
    showAgentDesigner = false, onCloseAgentDesigner, initialDesignerAgentId = null,
    showAgentWizard = false, onCloseAgentWizard,
    showStudio = false, studioRoute = { section: 'agents', id: null }, onCloseStudio,
    initialCoworkId = null,
    initialDocumentId = null,
    initialMeetingId = null,
    // Which published form /app/forms/:token is showing (page key 'formView').
    formViewToken = null, adminPath = null,
    // Projects is URL-driven now. `initialProjectRoute` is null when we are not
    // on a projects path, { projectId: null } for the list, and
    // { projectId, tab, sub } for one project (a tab, and optionally one item
    // inside it) — so the list and a workspace are distinct destinations
    // instead of the list only appearing once the detail view is closed.
    showProjects = false, initialProjectRoute = null, onProjectRouteChange, onCloseProjects,
    showSkillsPanel = false, onCloseSkillsPanel,
}: AgentHubProps) => {
    // Share/collaboration copy is user-facing and Dutch-translated, so it goes
    // through the same dictionary as the rest of the UI rather than being
    // hardcoded here.
    const { t } = useTranslation();
    // Permission helper - checks if user has a specific permission
    const hasPermission = (perm: string) => {
        const perms = user?.permissions || [];
        return perms.includes('all') || perms.includes(perm);
    };
    // Viewport detection — shared hook (see hooks/useViewport.js).
    //   isMobile  <768  — hamburger/overlay patterns
    //   isCompact 768–1279 — 13" laptops: auto-collapse sidebar, notebook as drawer
    //   isDesktop >=1280  — full split-pane layout
    const { isMobile, isCompact } = useViewport();
    // Auto-enable Simple Mode on phone-sized screens (<768px). We do NOT persist
    // this: the stored per-user preference (user.simpleMode) is the desktop
    // choice and stays untouched — on mobile we force the simplified surface on
    // top of it so Studio / Notebooks / Webpages / model-tier controls (cramped
    // or unusable on a phone) stay hidden. Sidebar + InputArea derive the same
    // value from the `isMobile` prop they already receive, and the broadcast
    // effect below propagates it to deep descendants (e.g. MessageItem). The
    // Settings toggle keeps reading the raw `user.simpleMode` so it still
    // reflects the real saved preference.
    const simpleMode = !!user?.simpleMode || isMobile;
    // ── Chat ⇄ Cowork ── (AgentHub/useComposerMode.ts)
    const { coworkMode, setCoworkMode, inCoworkMode, coworkComposer, setCoworkModeForAgent } = useComposerMode();


    // Notebook layout: split-pane sibling column at every breakpoint above
    // mobile. On compact (13" laptops) it takes a fixed ~420 px width so the
    // chat keeps usable room; on desktop it splits 50/50 with the chat. No
    // floating drawer or scrim — the notebook simply sits to the right of
    // the chat, the way users expect a split workspace.
    const notebookWrapperClass = isCompact
        ? "w-[min(420px,50%)] min-w-0 flex-shrink flex flex-col h-full border-l border-[var(--border-subtle)] animate-in slide-in-from-right duration-300"
        : "w-1/2 min-w-[min(400px,50%)] flex flex-col h-full border-l border-[var(--border-subtle)] animate-in slide-in-from-right duration-300";
    // A document or webpage beside the chat: a column whose width the person sets (ResizableSidePanel; the chat gets 400 px by default).
    const documentWrapperClass = "min-w-0 flex flex-col h-full border-l border-[var(--border-subtle)] animate-in slide-in-from-right duration-300";
    // Feature flags
    // Simple Mode also forces notebooks off — the toggle in /settings/simple-mode
    // hides the panel + buttons until the user turns Simple Mode back off.
    // `hasLicenseFeature('notebooks')` mirrors the sidebar + the `/api/notebooks*`
    // licence gate so the workspace notebook buttons / panel / open-in-notebook
    // wiring all disappear when the org's plan doesn't grant notebooks. The
    // `use_notebooks` RBAC permission check ALSO mirrors the sidebar
    // (Sidebar.jsx) and the server router guard (requirePermission) so a user
    // whose role lacks the permission doesn't see the in-chat notebook entry
    // points either — previously these buttons showed without that check.
    const { hasFeature: hasLicenseFeature } = useLicenseContext();
    const canUseNotebooksPerm = !!(user?.permissions?.includes('all') || user?.permissions?.includes('use_notebooks'));
    const notebooksEnabled = !simpleMode && user?.featureFlags?.notebooks !== false && hasLicenseFeature('notebooks') && canUseNotebooksPerm;
    const projectsEnabled = user?.featureFlags?.projects !== false;
    const meetingsAllowed = canOpenMeetings({ user, hasLicenseFeature, hasPermission });
    // What of the Toolbox the search may find for this person: the Toolbox's own gates.
    const toolboxSearch = useToolboxSearchAccess(user, hasPermission);
    const searchPlaces = useSearchPlaces({ user, hasPermission, isMobile, currentPage });
    // The pages behind the sidebar, loaded once the app is idle: a first click opens them at once.
    useEffect(() => preloadPlacePages([ProjectsHome]), []);
    // Core State
    const [selectedAgent, setSelectedAgent] = useState<AgentLike | null>(null);
    const [currentConversation, setCurrentConversation] = useState<IdRef | null>(null);
    // Sidebar defaults to its full-width state only on true desktops (>=1280).
    // Default to expanded on anything wider than a tablet; only small screens
    // start in icon-rail mode. The user can still toggle it.
    // A collapse the person chose is remembered per person (AgentHub/sidebarMemory).
    const { sidebarOpen, setSidebarOpen, toggleSidebar } = useRememberedSidebar(user?.id);
    // A phone screen's menu button opens the sidebar drawer (components/shell/phone).
    const openPhoneMenu = useCallback(() => setSidebarOpen(true), [setSidebarOpen]);
    const [studioFullscreen, setStudioFullscreen] = useState(false);
    const [showProjectsStore, setShowProjectsStore] = useState(false);
    // null = closed, '' = create-new, otherwise an existing project id
    const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
    // Only the icon rail while a child asks for the whole screen (AgentHub/sidebarMemory). Studio itself keeps
    // its panel: the Studio menu IS the panel beside the rail now (Sidebar.helpers studioPanel), so collapsing
    // on the way in left Studio without its menu.
    const workFocused = useWorkFocused();
    const {
        notebookContent, setNotebookContent,
        notebookSelection, setNotebookSelection,
        showNotebook, setShowNotebook,
        notebookLinkedId, setNotebookLinkedId,
        showGammaPreview, setShowGammaPreview,
        gammaPreview, setGammaPreview,
        sidePanelWebpageId, setSidePanelWebpageId,
        sidePanelWebpage, setSidePanelWebpage,
        sidePanelWebpageFiles, setSidePanelWebpageFiles,
        attachedWebpageSelection, setAttachedWebpageSelection,
        sidePanelReloadKey, setSidePanelReloadKey,
        sidePanelDocumentId,
        webpagePickerOpen, setWebpagePickerOpen,
        webpageButtonRef, webpageButtonRefDirect,
        openWebpageInSidePanel, closeWebpagePanel, clearWebpageSelection,
        openDocumentInSidePanel, closeDocumentPanel, sideFile,
    } = useSidePanelState();
    // An open document or webpage (its editor, or beside the chat) folds the menu to its rail too.
    useCollapseForRail(studioFullscreen || workFocused || !!sidePanelDocumentId || !!sidePanelWebpageId, sidebarOpen, setSidebarOpen);
    // Same unified entitlements snapshot as the /api/webpages gate (hasLicenseFeature
    // now delegates to EntitlementsContext.can) — mirrors the notebooks gate above.
    const canUseWebpagesSide = !simpleMode && hasLicenseFeature('webpages');
    // Remember which Studio item you were last in, for the sidebar's
    // "recently edited" panels. Recorded HERE rather than in each of the eight
    // editors, because this is the one place every route into a Studio item
    // passes through — sidebar click, in-app navigation, deep link and refresh
    // alike. Nothing is recorded for a bare section (no id).
    useEffect(() => {
        if (!showStudio) return;
        if (!studioRoute?.section || !studioRoute?.id) return;
        rememberStudioItem(studioRoute.section, studioRoute.id);
    }, [showStudio, studioRoute?.section, studioRoute?.id]);

    // The onboarding tour asks us to expand the sidebar before it spotlights a
    // sidebar nav item (the rail auto-collapses on narrow laptops / in Studio,
    // which would hide the highlight target). Desktop only.
    useEffect(() => {
        const onEnsureSidebar = () => { if (!isMobile) setSidebarOpen(true); };
        window.addEventListener('beeflow:tour-ensure-sidebar-open', onEnsureSidebar);
        return () => window.removeEventListener('beeflow:tour-ensure-sidebar-open', onEnsureSidebar);
    }, [isMobile, setSidebarOpen]);

    // When Simple Mode is turned ON, force-close any open side panels — the
    // panel buttons disappear in the same frame so we'd otherwise leave the
    // panel orphaned on screen with no way to close it. Also force the model
    // tier back to 'auto' since the selector is hidden.
    useEffect(() => {
        const on = simpleMode;
        // Broadcast so deep descendants (e.g. MessageItem) can hide
        // surface-level features like the "How I got this answer" panel
        // without prop-drilling. Mirrors the chatHistoryMode pattern.
        if (typeof window !== 'undefined') {
            window.__beeflowSimpleMode = on;
            window.dispatchEvent(new CustomEvent('beeflow:simpleModeChanged', { detail: on }));
        }
        if (on) {
            setShowNotebook(false);
            setShowGammaPreview(false);
            setSidePanelWebpageId(null);
            setSidePanelWebpage(null);
            setSelectedTier('auto');
        }
    }, [simpleMode, setShowNotebook, setShowGammaPreview, setSidePanelWebpageId, setSidePanelWebpage]);

    // The reasoning panel used to be broadcast from here, gated on platform
    // super-admin (BFSF-253). It is now on for everyone — MessageItem takes a
    // `showReasoning` prop that defaults to true, and only the public embed
    // page opts out. Nothing to broadcast, so the effect is gone.

    // Direct Chat State
    const [directChatMode, setDirectChatMode] = useState(() => window.innerWidth < 768);
    const [selectedTier, setSelectedTier] = useState('auto');
    const [currentDirectConversation, setCurrentDirectConversation] = useState<IdRef | null>(null);
    const [chatInput, setChatInput] = useState('');
    useEffect(() => {
        setShowGammaPreview(false);
        setGammaPreview(null);
    }, [directChatMode, setShowGammaPreview, setGammaPreview]);

    // Projects State. `projects` is the collaborative workspaces this person
    // belongs to (Studio Solutions are listed in Studio only), read through
    // the data layer so a create, rename or delete anywhere refreshes the
    // sidebar too. `activeProject` is the CHAT CONTEXT: the project whose
    // instructions and knowledge the next turn uses, and where a new chat is
    // filed. It is derived against the list, so a project that was deleted or
    // that this person was removed from drops out of the context by itself.
    const queryClient = useQueryClient();
    const projectsQuery = useProjectsQuery('workspace', projectsEnabled);
    const projects = (projectsEnabled && projectsQuery.data) || NO_PROJECTS;
    const [activeProject, setActiveProject] = useState<Project | null>(null);
    const activeProjectLive = !activeProject ? null
        : projectsQuery.isSuccess ? (projects.find(p => p.id === activeProject.id) || null)
            : activeProject;
    // A question left unanswered by a reload comes back in the composer, once, in the project it was asked in.
    useRestoredQuestion(user?.id, setChatInput, (projectId) => setActiveProject(projects.find(p => p.id === projectId) ?? { id: projectId } as Project));
    // "Edit" on a document of a project: its new chat is in that project.
    useHandedDocumentProject((projectId) => setActiveProject(projects.find(p => p.id === projectId) ?? { id: projectId } as Project));

    // The URL is the source of truth for which projects view is open. Keeping
    // these in sync one-way (route → state) means a reload, a deep link and a
    // back-button press all land in the same place, which none of them did
    // while this was local-only state.
    useEffect(() => {
        if (!showProjects) {
            setShowProjectsStore(false);
            return;
        }
        setShowProjectsStore(true);
        // `undefined` route id means the list; a real id means that project.
        setActiveProjectId(initialProjectRoute?.projectId ?? null);
        // Keyed on the route OBJECT, not only its id: the host hands over a new
        // one for every move (back/forward included), and Back to the same
        // project after a chat had hidden the page must still bring it back.
    }, [showProjects, initialProjectRoute]);

    // Navigate by changing the URL, not by flipping local booleans, so history
    // records the move. Falls back to local state when the host didn't wire the
    // callback (embedded/preview renders of AgentHub).
    // The local view is set as well: the route may not change at all (the same
    // project clicked again after a chat hid the page), and then nothing else
    // would bring the page back.
    const goToProject = useCallback((projectId: string | null, tab?: string | null | undefined, sub?: string | null | undefined) => whenMayNavigate(() => {
        // Ask first: a cancelled "unsaved settings" prompt must leave view and
        // URL where they are. The workspace clears its dirty flag when the
        // reader confirms, so the host's own check afterwards passes silently.
        setShowProjectsStore(true);
        setActiveProjectId(projectId ?? null);
        if (onProjectRouteChange) onProjectRouteChange(projectId, tab, sub);
    }), [onProjectRouteChange]);
    const closeProjects = useCallback(() => {
        if (onCloseProjects) onCloseProjects();
        else { setShowProjectsStore(false); setActiveProjectId(null); }
    }, [onCloseProjects]);

    // Chat History Mode — "all-chats" (default: one timeline) or "per-agent" (chosen in Settings).
    // Initial value is null because scopedStorage isn't populated until App.jsx's
    // setCurrentUser fires. The useEffect below hydrates on first render.
    const { chatHistoryMode, setChatHistoryMode, activeSkillIds, handleToggleSkill } = useHubPrefs(user?.id);
    const [directSessionSkills, setDirectSessionSkills] = useState<SessionSkill[]>([]);
    const [directActivatedSessionSkillIds, setDirectActivatedSessionSkillIds] = useState<string[]>([]);
    // Knowledge bases attached to the current direct chat. Persisted on the
    // conversation since C3: the detail GET hands back the authorised list on
    // every load, and the composer writes changes through PATCH — so this is a
    // mirror of the server's column, not a session-local preference.
    const [directChatKBIds, setDirectChatKBIds] = useState<string[]>([]);
    const [directCompletedSessionSkillIds, setDirectCompletedSessionSkillIds] = useState<string[]>([]);

    // The lists the hub shows: slices that own their state (AgentHub/use*.ts).
    const { favorites, setFavorites } = useAgentFavorites(user?.id);
    const { agents, agentCategories, refreshAgents } = useAgentCatalog();
    const { directChatKbs } = useHubKnowledgeBases(directChatMode);
    const {
        conversations, directConversations, conversationLabels, allAgentConversations, modelTiers, chatsLoading,
        setConversations, setDirectConversations, setConversationLabels, setAllAgentConversations,
        loadConversations, loadDirectConversations, loadLabels, loadModelTiers,
    } = useConversationLists({ selectedAgentId: selectedAgent?.id, directChatMode, chatHistoryMode });
    const {
        designMode, setDesignMode,
        showMarketplace, setShowMarketplace,
        showSearch, setShowSearch,
        showMemoryPanel, setShowMemoryPanel,
        showAgentMenu, setShowAgentMenu,
    } = useHubOverlays({
        pages: { showSettings, showAgentDesigner, showAgentWizard, showStudio, showSkillsPanel },
        setShowProjectsStore, setActiveProjectId,
    });
    // The chat core: engine, voice turns, scroll, opening conversations.
    const {
        messages, setMessages, appendMessage, isLoading, sendMessage, stopGenerating, retryMessage, editAndRegenerate, answerForm,
        incognito, setIncognito, leaveIncognito, turnConversation, chatSignals,
        conversationStarted, handleVoiceTurnComplete,
        agentAttachedSkillIds,
        messagesEndRef, messagesContainerRef, shouldForceScrollRef, openAtLatest,
        selectConversation, selectDirectConversation, beginSelection, cancelSelection, canWriteConversation, resetChatContext, selectionPending,
    } = useAgentHubData({
        user,
        route: { initialAgentId, initialConversationId, initialDirectConvId },
        chat: {
            agents, selectedAgent, setSelectedAgent, directChatMode, setDirectChatMode, setChatInput,
            currentConversation, setCurrentConversation, currentDirectConversation, setCurrentDirectConversation,
            selectedTier, setSelectedTier, activeProject: activeProjectLive, coworkMode, setCoworkMode,
            // The projects may not have arrived yet at startup: a bare id stands in until activeProjectLive reads the row.
            adoptProject: (projectId) => setActiveProject(projectId ? projects.find(p => p.id === projectId) ?? { id: projectId } as Project : null),
        },
        skills: {
            activeSkillIds, directSessionSkills, directActivatedSessionSkillIds,
            setDirectSessionSkills, setDirectActivatedSessionSkillIds, setDirectCompletedSessionSkillIds,
            directChatKBIds, setDirectChatKBIds,
        },
        notebook: {
            notebooksEnabled, notebookContent, setNotebookContent, notebookSelection, setNotebookSelection,
            showNotebook, setShowNotebook, setNotebookLinkedId,
        },
        gamma: { setShowGammaPreview, setGammaPreview },
        webpage: {
            sidePanelWebpageId, sidePanelWebpage, sidePanelWebpageFiles, setSidePanelWebpageFiles,
            setSidePanelReloadKey, sidePanelDocumentId, closeDocumentPanel, attachedWebpageSelection, sideFile,
        },
        lists: { refreshAgents, loadConversations, loadDirectConversations, loadLabels, loadModelTiers },
    });
    // The file beside the chat: follows new versions of the file, closes when another chat opens.
    useSideFileInChat({ directChatMode, chat: currentDirectConversation, messages, sideFile, others: [showNotebook, showGammaPreview, sidePanelWebpageId, sidePanelDocumentId],
        document: { id: sidePanelDocumentId, open: openDocumentInSidePanel }, onScreen: currentPage === 'agents', onChatGone: (chatId) => { handleDirectConversationGone(chatId); void loadDirectConversations(); } });


    useRememberLastChat(selectedAgent?.id ?? null, directChatMode); // for the next device (server)
    // "All Chats" aggregation + window-event listeners (chat-history-mode
    // switch, NotificationCenter's "Open in Direct Chat"). Same hook order as
    // the inline effects it replaces.
    useDirectChatEvents({
        setChatHistoryMode,
        isMobile, setSidebarOpen,
        setDirectChatMode, setSelectedAgent,
        setCurrentConversation, setCurrentDirectConversation, setMessages,
        setNotebookContent, setNotebookSelection, setShowNotebook, setNotebookLinkedId,
        updateDirectChatUrl, loadDirectConversations, loadModelTiers, selectConversation,
        showChat: () => closeAllOverlays(),
        beginSelection, resetChatContext: () => { resetChatContext(); setChatInput(''); },
    });

    // A restored selectedTier the server does not return (a beta revoked, a retired tier) falls back so reads like
    // modelTiers[selectedTier] never see undefined: to the tier that replaced it (utils/retiredTiers), else 'auto'.
    useEffect(() => {
        const keys = Object.keys(modelTiers || {});
        if (keys.length === 0 || keys.includes(selectedTier)) return;
        const replacement = readRetiredTier(selectedTier);
        setSelectedTier(keys.includes(replacement) ? replacement : keys.includes('auto') ? 'auto' : keys[0]);
    }, [modelTiers, selectedTier]);

    // Populate a read-only diagnostics bag on window so ErrorBoundary can
    // include role/tier context in crash reports without having to plumb
    // hook state through the boundary.
    useEffect(() => {
        try {
            window.__APP_DIAGNOSTICS__ = {
                userRole: user?.isAdmin ? 'admin' : (user?.role || 'user'),
                featureFlags: {
                    permissions: Array.isArray(user?.permissions) ? user.permissions : [],
                    betaFeatures: Array.isArray(user?.betaFeatures) ? user.betaFeatures : [],
                    selectedTier,
                    modelTierKeys: Object.keys(modelTiers || {}),
                },
            };
        } catch (err) { logger.debug('ignore', err); }
    }, [user, selectedTier, modelTiers]);

    // Sidebar-row conversation bookkeeping: project filing/sharing, rename,
    // pin, labels. Plain closures, no hooks — moved verbatim.
    const { confirm, confirmDialog } = useConfirm();
    const {
        handleShareToProject, handleMoveToProject,
        handleRenameConversation, handlePinConversation, handleLabelConversation,
        handleCreateLabel, handleDeleteLabel, handleEditLabel,
    } = useConversationMeta({
        t, directChatMode, selectedAgent,
        loadDirectConversations, loadConversations,
        setDirectConversations, setConversations, setConversationLabels, setAllAgentConversations,
        confirm,
    });

    // Single source of truth for "user navigated somewhere — dismiss every
    // floating overlay first" (AgentHub/hubOverlays.ts). Every navigation
    // entry point should call this before changing state.
    const closeAllOverlays = createCloseAllOverlays({
        onCloseSettings, onCloseAgentDesigner, onCloseAgentWizard, onCloseStudio, onCloseSkillsPanel,
        currentPage, onNavigate,
        setShowMarketplace, setShowProjectsStore, setActiveProjectId,
        isMobile, setSidebarOpen,
    });

    // Navigation-level handlers (select agent/conversation, direct chat, new
    // chat, delete, search routing, favourites, unpublish, notebook save).
    // Plain closures, no hooks — moved verbatim; closeAllOverlays is built
    // just above (pinned by AgentHub.overlayOrder.test.js) and is passed in.
    const {
        handleSelectAgent, handleDirectChat,
        handleSelectDirectConversation, handleDeleteDirectConversation, handleDirectConversationGone, handleDropUntouchedDirectConversation,
        handleNewChat, handleDeleteConversation, handleSearchResultSelect,
        getGroupedConversations, handleToggleFavorite, handleUnpublishAgent,
        saveNotebook, handleOpenInNotebook,
    } = useAgentHubActions({
        agents, conversations, favorites, setFavorites,
        selectedAgent, setSelectedAgent, directChatMode, setDirectChatMode,
        currentConversation, setCurrentConversation,
        currentDirectConversation, setCurrentDirectConversation,
        setConversations, setDirectConversations, setAllAgentConversations,
        setMessages, setDirectSessionSkills, setDirectActivatedSessionSkillIds, setDirectCompletedSessionSkillIds,
        setDirectChatKBIds,
        setNotebookContent, setNotebookSelection, setShowNotebook,
        notebookLinkedId, setNotebookLinkedId,
        setSelectedTier, setDesignMode,
        setShowMarketplace,
        setShowProjectsStore, setActiveProjectId, setShowSearch,
        isMobile, setSidebarOpen, closeAllOverlays,
        updateAgentUrl, updateDirectChatUrl,
        refreshAgents, selectConversation, loadDirectConversations, loadModelTiers,
        onNavigate,
        confirm,
        selectDirectConversation, cancelSelection, canWriteConversation,
        clearActiveProject: () => setActiveProject(null), setChatInput,
    });
    // A chat Edit in Documents made for a file and left without a word goes.
    useDropUntouchedFileChats({ chatId: directChatMode ? currentDirectConversation?.id ?? null : null, onScreen: currentPage === 'agents', messages, drop: handleDropUntouchedDirectConversation });

    // ── Project workspace → chat ─────────────────────────────────────────
    // A chat started from a project's composer: the project becomes the chat
    // context, a new direct or agent chat opens, the first message is sent and,
    // when asked, the new conversation is shared with the project's members.
    const { startChat: startProjectChat } = useProjectChatStart({
        t, agents,
        setActiveProject,
        leaveProjectsPage: closeProjects,
        openDirectChat: handleDirectChat,
        openAgentChat: handleSelectAgent,
        sendMessage, setChatInput,
        activeProjectId: activeProjectLive?.id ?? null,
        isLoading, directChatMode,
        selectedAgentId: selectedAgent?.id ?? null,
        directConversationId: currentDirectConversation?.id ?? null,
        agentConversationId: currentConversation?.id ?? null,
        messages,
        turnConversation,
    });

    // Chat context that follows a conversation or project, and the sidebar's
    // select/open handlers (AgentHub/hubNavigation.ts).
    const {
        openProjectThread, openActiveProject,
        onSelectConversation, onSelectDirectConversation, onSelectAllChatsConversation,
        onOpenProject, onNewChatInProject, onCreateProject, onBrowseProjects,
    } = createHubNavigation({
        t, agents, selectedAgent, isMobile,
        setActiveProject, setSidebarOpen,
        closeAllOverlays, closeProjects,
        goToProject: (...args) => { cancelSelection(); goToProject(...args); },
        handleSelectAgent, handleDirectChat, handleSelectDirectConversation, selectConversation,
    });


    // The one search: the sidebar field, Ctrl+K and the phone top bar's magnifier.
    // The search floats above every page (Studio, Settings, a project): it closes nothing under it, so Search in
    // Studio stays in Studio. On a phone the drawer goes, or the search would open behind it.
    const openSearch = () => { if (isMobile) setSidebarOpen(false); setShowSearch(true); };
    const shownPage = showProjectsStore && currentPage === 'agents' ? 'projects' : currentPage;
    useHubPageTitle({ currentPage: shownPage, agentName: directChatMode ? null : selectedAgent?.name, showSettings, showMarketplace, studioRoute, activeProjectId, projects,
        chats: sidebarConversations({ chatHistoryMode, allAgentConversations, directChatMode, directConversations, groupedConversations: getGroupedConversations(), activeProject: null }), openChatId: currentDirectConversation?.id ?? currentConversation?.id ?? null }, t);
    if (designMode) {
        return (
            <Suspense fallback={<LazyFallback />}>
                <AgentDesignerPanel
                    agent={selectedAgent}
                    user={user}
                    onClose={() => setDesignMode(false)}
                    onSave={(newAgent?: AgentLike | null) => {
                        if (newAgent && newAgent.id) {
                            setSelectedAgent(newAgent);
                            refreshAgents();
                        }
                    }}
                    onDelete={() => {
                        handleSelectAgent(null);
                        setDesignMode(false);
                        refreshAgents();
                    }}
                />
            </Suspense>
        );
    }

    // Right-hand split column shared by the agent-chat and direct-chat layouts.
    // The notebook / gamma-preview / webpage panels are mutually exclusive and
    // render identically in both modes apart from which conversation id the
    // notebook binds to (and the onAskAI debug log's mode tag).
    const sidePanelProps = {
        isMobile, notebooksEnabled, notebookWrapperClass, documentWrapperClass, showNotebook, setShowNotebook, showGammaPreview, setShowGammaPreview,
        notebookContent, setNotebookContent, setNotebookSelection, saveNotebook, handleOpenInNotebook, isLoading, selectedAgent,
        sendMessage, user, currentConversation, currentDirectConversation, notebookLinkedId, setNotebookLinkedId, gammaPreview,
        setGammaPreview, sidePanelWebpageId, closeWebpagePanel, setSidePanelWebpage, setSidePanelWebpageFiles,
        setAttachedWebpageSelection, sidePanelReloadKey, onNavigate, sidePanelDocumentId, closeDocumentPanel, sideFile, messages, appendMessage,
    };
    const renderSidePanels = (mode: 'agent' | 'direct') => <ChatSidePanels mode={mode} {...sidePanelProps} />;
    return (
        <Suspense fallback={<LazyFallback />}>
        <ProjectLiveProvider projectId={showProjectsStore && activeProjectId ? activeProjectId : null} currentUserId={user?.id ?? null}><AdminMenuSlotProvider afterSelect={() => { if (isMobile) setSidebarOpen(false); }}>
        <div className="flex h-full bg-[var(--bg-primary)] overflow-hidden">
            <SkipLink />
            <Sidebar
                key={JSON.stringify([user?.id, user?.organizationId])}
                isOpen={sidebarOpen}
                isMobile={isMobile}
                onClose={() => setSidebarOpen(false)}
                toggleSidebar={toggleSidebar}
                onNewChat={handleNewChat}
                selectedAgent={selectedAgent}
                onClearSelection={() => handleSelectAgent(null)}
                favorites={favorites}
                agents={agents}
                groupedConversations={getGroupedConversations()}
                currentConversation={currentConversation}
                onSelectConversation={onSelectConversation}
                onDeleteConversation={handleDeleteConversation}
                onSelectAgent={handleSelectAgent}
                onOpenMarketplace={() => { closeAllOverlays(); setShowMarketplace(true); }}
                onOpenSearch={openSearch}
                hasPermission={hasPermission}
                user={user}
                onLogout={onLogout}
                onNavigate={(page: string) => { if (isMobile) setSidebarOpen(false); onNavigate(page); }}
                // The projects view is the page in the main column whenever it is shown,
                // so the sidebar selects it (and not New chat) even before the address follows.
                currentPage={shownPage}
                studioRoute={studioRoute}
                showSettings={showSettings}
                showAgentDesigner={showAgentDesigner}
                showSkillsPanel={showSkillsPanel}
                showMarketplace={showMarketplace}
                onDirectChat={handleDirectChat}
                directChatMode={directChatMode}
                directConversations={directConversations}
                onSelectDirectConversation={onSelectDirectConversation}
                onDeleteDirectConversation={handleDeleteDirectConversation}
                currentDirectConversation={currentDirectConversation}
                onToggleFavorite={handleToggleFavorite}
                projects={projects}
                activeProject={activeProjectLive}
                onOpenProject={onOpenProject}
                onNewChatInProject={onNewChatInProject}
                onCreateProject={onCreateProject}
                onBrowseProjects={onBrowseProjects}
                onMoveToProject={handleMoveToProject}
                onShareToProject={handleShareToProject}
                onRenameConversation={handleRenameConversation}
                onPinConversation={handlePinConversation}
                onLabelConversation={handleLabelConversation}
                conversationLabels={conversationLabels}
                onCreateLabel={handleCreateLabel}
                onDeleteLabel={handleDeleteLabel}
                onEditLabel={handleEditLabel}
                chatHistoryMode={chatHistoryMode}
                allAgentConversations={allAgentConversations}
                chatsLoading={chatsLoading}
                onSelectAllChatsConversation={onSelectAllChatsConversation}
            />
            {/* The page: the one main landmark, and where "Skip to content" lands. */}
            <main id={MAIN_ID} tabIndex={-1} className="flex-1 flex flex-col min-w-0 relative outline-none focus-visible:[outline:var(--ui-focus-width)_solid_var(--ui-focus)] focus-visible:[outline-offset:calc(-1*var(--ui-focus-width))]">
                <PhoneMenuContext.Provider value={openPhoneMenu}>
                <ShellSearchContext.Provider value={openSearch}>
                {/* The page's own boundary: a page still loading never takes the sidebar with it. */}
                <Suspense fallback={<LazyFallback />}>
                <HubMainContent
                    {...{
                        showSettings, showStudio, showAgentDesigner, showAgentWizard, currentPage,
                        showSkillsPanel, showMarketplace, showProjectsStore,
                        user, t, isMobile, onNavigate, hasPermission,
                        onLogout, onUpdateUser, onCloseSettings, studioRoute, onCloseStudio, modelTiers, setStudioFullscreen,
                        initialDesignerAgentId, onCloseAgentDesigner, onCloseAgentWizard,
                        initialCoworkId, initialDocumentId, initialMeetingId, meetingsAllowed, formViewToken, adminPath, canUseWebpagesSide,
                        onCloseSkillsPanel, activeSkillIds, handleToggleSkill, agents, favorites, agentCategories,
                        handleToggleFavorite, handleSelectAgent, setShowMarketplace, handleUnpublishAgent,
                        activeProjectId, initialProjectRoute, projects, projectsQuery, projectsEnabled, goToProject, closeProjects,
                        queryClient, activeProject, setActiveProject, openProjectThread, startProjectChat, notebooksEnabled,
                        handleSearchResultSelect, toolboxSearch,
                    }}
                    chat={{
                        selectedAgent, directChatMode, t, setActiveProject,
                        isMobile, setSidebarOpen, user, onNavigate, favorites, showAgentMenu, setShowAgentMenu,
                        handleNewChat, handleToggleFavorite, handleUnpublishAgent,
                        coworkMode, setCoworkMode, setCoworkModeForAgent, conversationStarted, notebooksEnabled, inCoworkMode,
                        sidePanelDocumentId, openDocumentInSidePanel, closeDocumentPanel,
                        canUseWebpagesSide, webpageButtonRef, webpageButtonRefDirect, sidePanelWebpageId, closeWebpagePanel,
                        webpagePickerOpen, setWebpagePickerOpen, openWebpageInSidePanel,
                        messagesContainerRef, messagesEndRef, shouldForceScrollRef, messages, chatInput, setChatInput,
                        sendMessage, stopGenerating, isLoading, selectionPending, activeSkillIds, agentAttachedSkillIds, handleToggleSkill,
                        handleVoiceTurnComplete, coworkComposer, currentConversation, retryMessage, editAndRegenerate, answerForm,
                        modelTiers, selectedTier, setSelectedTier, renderSidePanels, activeProjectLive, openActiveProject, chatSignals,
                        directSessionSkills, directActivatedSessionSkillIds, directCompletedSessionSkillIds,
                        currentDirectConversation, directChatKbs, directChatKBIds, setDirectChatKBIds,
                        currentDirectConversationRow: directConversations.find(c => c.id === currentDirectConversation?.id) ?? null,
                        attachedWebpageSelection, clearWebpageSelection, setAttachedWebpageSelection, sideFile,
                        onCloseSettings, onCloseAgentDesigner, setShowMarketplace, incognito, setIncognito, leaveIncognito,
                        onStartDirectChat: handleDirectChat,
                        chatHome: { projects, onRename: handleRenameConversation, onMove: handleMoveToProject },
                        addChatMessage: appendMessage,
                    }}
                />
                </Suspense>
                </ShellSearchContext.Provider>
                </PhoneMenuContext.Provider>
            </main>
            {/* The one search (Ctrl+K here, in a project and in Studio): chats, documents, projects, agents, … */}
            <SearchOverlay
                isOpen={showSearch} onClose={() => setShowSearch(false)}
                onSelectResult={handleSearchResultSelect} agents={agents} onSelectAgent={handleSelectAgent}
                onOpenThread={openProjectThread} onNavigate={onNavigate}
                toolbox={toolboxSearch} places={searchPlaces}
            />
            {/* Memory Panel */}
            {
                showMemoryPanel && (
                    <MemoryPanel
                        agentId={selectedAgent?.id}
                        onClose={() => setShowMemoryPanel(false)}
                    />
                )
            }
            {confirmDialog}
        </div >
        </AdminMenuSlotProvider></ProjectLiveProvider>
        </Suspense>
    );
};

export default AgentHub;
