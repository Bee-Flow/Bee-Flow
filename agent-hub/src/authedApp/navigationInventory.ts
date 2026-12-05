import { HOME, type Shows } from './navigationHarness';

/**
 * Every page or view agent-hub can show, the address that opens it and the
 * navigation call that reaches it: the contract a router has to keep.
 *
 * The address is the state: router/history.ts publishes every move (navigate()
 * and popstate), authedApp/useAppRoute.ts derives the page and its ids from
 * the address through the route table in authedApp/appRoutes.ts, and
 * authedApp/navigationTargets.ts turns the page names the 180 onNavigate call
 * sites speak into one address each. AgentHub picks its main-content slot from
 * the derived flags (AgentHub/HubMainContent.tsx); AppRoutes.tsx answers the
 * public paths (embed, demo, forms, public apps, DSR, the marketing gate)
 * before any of that.
 *
 * The onNavigate / navigateToPage call sites outside tests name these
 * families: studio 46, admin 20, agents 9, settings 3, notebooks 2, forms 2,
 * projects 1, org-settings 1, cowork 1, agentDesigner 1 (the rest build the
 * target at run time).
 *
 * `flags` names what useAppRoute derives for the row (the ids handed to the
 * page). A row with `fails` pins a bug: its test asserts what a person would
 * expect and runs as `it.fails`, so fixing the bug turns it red and the mark
 * has to go.
 */
export interface Row {
    /** The page key of the route (appRoutes.ts). */
    page: string;
    /** What the route derives for the page (ids and flags it is opened with). */
    flags?: string;
    /** The address a cold load starts at. */
    url: string;
    /** Where the address bar ends up when the app rewrites it on load; default `url`. */
    lands?: string;
    shows: Shows;
    /** The navigateToPage target (what an `onNavigate` call passes); none = only reachable by address. */
    nav?: string;
    /** The address that call writes; default `lands ?? url`. */
    navUrl?: string;
    /** One line each: why the expected behaviour fails today, for the cold load and for the navigation call. */
    fails?: { load?: string; nav?: string };
}

export const APP_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

export const INVENTORY: Row[] = [
    // ── Home and chat (AgentHub writes /app/a/… and /app/d/… itself) ───────
    // An agent that is not in the person's list (these rows: none is) opens the composer, and the address stops naming it.
    { page: 'agents', url: '/app', shows: HOME, nav: 'home' },
    { page: 'agents', flags: 'initialAgentId', url: '/app/a/ag1', lands: '/app', shows: HOME },
    { page: 'agents', flags: 'initialAgentId, initialConversationId', url: '/app/a/ag1/c1', lands: '/app', shows: HOME },
    { page: 'agents', flags: 'initialAgentId', url: '/app/agent/ag1', lands: '/app', shows: HOME },
    { page: 'agents', flags: 'initialDirectConvId', url: '/app/d/c1', shows: { testId: 'chat-input-form' } },
    { page: 'agents', flags: 'initialAgentId (legacy bare path)', url: '/a/ag1', lands: '/app', shows: HOME },
    { page: 'agents', flags: 'initialDirectConvId (legacy bare path)', url: '/d/c1', lands: '/app/d/c1', shows: { testId: 'chat-input-form' } },
    // ── Settings, the admin dashboard, organisation settings ──────────────
    { page: 'settings', flags: 'showSettings', url: '/app/settings', shows: { current: 'settings-nav-preferences' }, nav: 'settings' },
    { page: 'settings', flags: 'showSettings', url: '/app/settings/memory', shows: { current: 'settings-nav-memory' }, nav: 'settings/memory' },
    { page: 'admin', flags: 'adminPath', url: '/app/admin', shows: { nav: 'Admin Dashboard' }, nav: 'admin' },
    // The hub's sections are rows of the dashboard rail (no section column of its own).
    { page: 'admin', flags: 'adminPath', url: '/app/admin/ai-config', shows: { testId: 'admin-tab-ai-config' }, nav: 'admin/ai-config' },
    { page: 'admin', flags: 'adminPath (legacy bare path)', url: '/admin', shows: { nav: 'Admin Dashboard' } },
    // The organisation's Agents page left the dashboard: its addresses forward to Studio → Agents (replace).
    { page: 'studio', flags: '→ studio/agents (replace)', url: '/app/admin/agents', lands: '/app/studio/agents', shows: { current: 'rail-agents' }, nav: 'admin/agents' },
    { page: 'studio', flags: '→ studio/agents (replace)', url: '/app/admin/agents/chat', lands: '/app/studio/agents', shows: { current: 'rail-agents' } },
    // A desktop opens each tab of the old organisation settings page in the dashboard when the
    // dashboard opens that row for the viewer (pages/OrgSettings), the Agents tab in Studio; a phone keeps the page.
    { page: 'orgSettings', flags: 'orgSettingsPath', url: '/app/org-settings', lands: '/app/admin/organisation/info', shows: { testId: 'admin-tab-organisation' }, nav: 'orgSettings' },
    { page: 'orgSettings', flags: 'orgSettingsPath', url: '/app/org-settings/agents', lands: '/app/studio/agents', shows: { current: 'rail-agents' }, nav: 'org-settings/agents' },
    { page: 'orgSettings', flags: 'orgSettingsPath (legacy bare path)', url: '/org-settings', lands: '/app/admin/organisation/info', shows: { testId: 'admin-tab-organisation' } },
    { page: 'billing', flags: '→ the organisation licence page (replace)', url: '/app/billing', lands: '/app/admin/organisation/license', shows: { nav: 'Admin Dashboard' }, nav: 'billing' },
    // ── Agent editors ─────────────────────────────────────────────────────
    // Without an agent the editor is Studio's agents section (replace, so Back skips it).
    { page: 'agentDesigner', flags: '→ studio/agents (replace)', url: '/app/agent-designer', lands: '/app/studio/agents', shows: { current: 'rail-agents' }, nav: 'agentDesigner' },
    { page: 'agentDesigner', flags: 'showAgentDesigner, designerAgentId', url: '/app/agent-designer/ag1', shows: { heading: 'Agents' }, nav: 'agentDesigner:ag1' },
    // The wizard has its own address and keeps it (AgentStudio only moves to Studio inside Studio).
    { page: 'agentWizard', flags: 'showAgentWizard', url: '/app/agent-wizard', shows: { text: 'Create empty agent' }, nav: 'agentWizard' },
    { page: 'agentDesignerAdvanced', flags: 'designerAgentId', url: '/app/agent-designer-advanced', shows: { text: 'Agent Designer' }, nav: 'agentDesignerAdvanced' },
    { page: 'agentDesignerAdvanced', flags: 'designerAgentId', url: '/app/agent-designer-advanced/ag1', shows: { text: 'Agent Designer' }, nav: 'agentDesignerAdvanced:ag1' },
    // ── Studio ────────────────────────────────────────────────────────────
    { page: 'studio', flags: 'showStudio, studioRoute', url: '/app/studio', shows: { testId: 'studio-start' } },
    // 'studio' alone opens the agents section, not the Start page /app/studio shows.
    { page: 'studio', flags: 'showStudio, studioRoute', url: '/app/studio/agents', shows: { current: 'rail-agents' }, nav: 'studio' },
    { page: 'studio', flags: 'showStudio, studioRoute', url: '/app/studio/automations', shows: { current: 'rail-aiTasks' }, nav: 'studio/automations' },
    { page: 'studio', flags: 'showStudio, studioRoute (id, view)', url: '/app/studio/automations/t1?view=runs', shows: { current: 'rail-aiTasks' }, nav: 'studio/automations/t1?view=runs' },
    { page: 'studio', flags: 'showStudio, studioRoute (id)', url: '/app/studio/knowledge/kb1', shows: { testId: 'kb-detail-page' }, nav: 'studio/knowledge/kb1' },
    // Making webpages is Studio's again (Apps only opens them): the Studio addresses stay in Studio.
    { page: 'studio', flags: 'showStudio, studioRoute', url: '/app/studio/webpages', shows: { current: 'rail-webpages' }, nav: 'studio/webpages' },
    { page: 'studio', flags: 'showStudio, studioRoute (id)', url: '/app/studio/webpages/w1', shows: { current: 'rail-webpages' }, nav: 'studio/webpages/w1' },
    { page: 'studio', flags: 'showStudio, studioRoute (approval)', url: '/app/approvals/apr1', shows: { text: 'All approvals' }, nav: 'studio/approvals/apr1' },
    { page: 'studio', flags: '→ approvals (replace)', url: '/app/studio/approvals/apr1', lands: '/app/approvals/apr1', shows: { text: 'All approvals' } },
    { page: 'studio', flags: 'legacy automations page', url: '/app/automations/t1', shows: { current: 'rail-aiTasks' }, nav: 'aiTasks:t1', navUrl: '/app/studio/automations/t1' },
    { page: 'studio', flags: 'legacy automations page', url: '/app/routines', shows: { current: 'rail-aiTasks' } },
    { page: 'studio', flags: 'legacy automations page', url: '/app/ai-tasks', shows: { current: 'rail-aiTasks' } },
    { page: 'notebooks', flags: '→ studio/documents (replace)', url: '/app/notebooks', lands: '/app/studio/documents', shows: { current: 'rail-documents' }, nav: 'notebooks' },
    { page: 'studio', flags: 'showStudio, studioRoute (notebook)', url: '/app/notebooks/n1', shows: { testId: 'notebook-load-error' }, nav: 'notebooks/n1', navUrl: '/app/studio/documents/notebook/n1' },
    { page: 'webpages', flags: '→ apps/webpages (replace)', url: '/app/webpages', lands: '/app/apps/webpages', shows: { heading: 'Webpages' } },
    // ── Cowork ────────────────────────────────────────────────────────────
    { page: 'cowork', flags: 'initialCoworkId', url: '/app/cowork', shows: { testId: 'cowork-page' }, nav: 'cowork' },
    // A page of Cowork is a destination (a task by its id, the others by name): opening one pushes, from the
    // Cowork home too, so Back returns to where it was opened (navigation.history.test.tsx has the home's case).
    { page: 'cowork', flags: 'initialCoworkId', url: '/app/cowork/cw1', shows: { testId: 'cowork-page-frame' }, nav: 'cowork/cw1' },
    { page: 'cowork', flags: 'initialCoworkId (a page by name)', url: '/app/cowork/preferences', shows: { testId: 'cowork-settings-panel' }, nav: 'cowork/preferences' },
    { page: 'cowork', flags: 'initialCoworkId (legacy)', url: '/app/work', shows: { testId: 'cowork-page' } },
    { page: 'cowork', flags: 'initialCoworkId (legacy Studio tab)', url: '/app/studio/cowork/cw1', shows: { testId: 'cowork-page' } },
    // ── Meetings (a place of More: More is lit for it, unless the person keeps it in the menu; its Studio and older addresses forward) ──
    { page: 'meetings', flags: 'initialMeetingId', url: '/app/meetings', shows: { current: 'nav-more' }, nav: 'meetings' },
    { page: 'meetings', flags: 'initialMeetingId', url: '/app/meetings/m1', shows: { current: 'nav-more' }, nav: 'meetings/m1' },
    { page: 'meetings', flags: '→ meetings (replace)', url: '/app/studio/meeting-notes', lands: '/app/meetings', shows: { current: 'nav-more' }, nav: 'studio/meeting-notes', navUrl: '/app/meetings' },
    { page: 'meetingNotes', flags: '→ meetings (replace)', url: '/app/meeting-notes', lands: '/app/meetings', shows: { current: 'nav-more' } },
    // ── Chats: no place of their own; the sidebar's list is the whole history and the old address forwards ──
    { page: 'agents', flags: '→ home (replace)', url: '/app/chats', lands: '/app', shows: { testId: 'sidebar-history' } },
    // ── Documents, projects, published apps and forms ─────────────────────
    { page: 'documents', flags: 'initialDocumentId', url: '/app/documents', shows: { testId: 'documents-library' }, nav: 'documents' },
    { page: 'documents', flags: 'initialDocumentId', url: '/app/documents/d1', shows: { text: 'Document not found.' }, nav: 'documents/d1' },
    { page: 'projects', flags: 'showProjects, initialProjectRoute', url: '/app/projects', shows: { testId: 'projects-home' }, nav: 'projects' },
    { page: 'projects', flags: 'showProjects, initialProjectRoute (create)', url: '/app/projects/new', shows: { testId: 'project-create' }, nav: 'projects/new' },
    { page: 'projects', flags: 'showProjects, initialProjectRoute (id)', url: '/app/projects/p1', shows: { testId: 'project-workspace' }, nav: 'projects/p1' },
    { page: 'projects', flags: 'showProjects, initialProjectRoute (id, tab)', url: '/app/projects/p1/chats', shows: { testId: 'project-workspace' }, nav: 'projects/p1/chats' },
    { page: 'projects', flags: 'showProjects, initialProjectRoute (my tasks)', url: '/app/tasks', shows: { testId: 'tasks-home' }, nav: 'tasks' },
    { page: 'toolbox', url: '/app/more', shows: { testId: 'more-overview' }, nav: 'toolbox' },
    { page: 'toolbox', flags: '→ more (replace)', url: '/app/apps', lands: '/app/more', shows: { testId: 'more-overview' } },
    { page: 'webpages', flags: 'webpageId (from the address)', url: '/app/apps/webpages', shows: { heading: 'Webpages' }, nav: 'webpages' },
    { page: 'apps', url: '/app/apps/list', shows: { heading: 'Applications' }, nav: 'apps' },
    { page: 'appRun', flags: 'appRunId', url: `/app/apps/${APP_ID}`, shows: { text: 'This app is not available to you' }, nav: `apps/${APP_ID}` },
    { page: 'forms', url: '/app/forms', shows: { heading: 'Forms' }, nav: 'forms' },
    { page: 'formView', flags: 'formViewToken', url: '/app/forms/tok1', shows: { heading: 'This form is not available' }, nav: 'forms/tok1' },
    { page: 'templates', flags: '→ documents?tab=templates (replace)', url: '/app/templates', lands: '/app/documents?tab=templates', shows: { testId: 'templates-by-output' }, nav: 'templates' },
    { page: 'search', url: '/app/search', shows: { testId: 'search-page' }, nav: 'search' },
    { page: 'uiGallery', url: '/app/ui-gallery', shows: { heading: 'Component gallery' }, nav: 'uiGallery' },
    { page: 'settings', flags: 'learning tab', url: '/app/learn', shows: { current: 'nav-more' } },
    { page: 'settings', flags: '→ learn (replace)', url: '/app/settings/learning', lands: '/app/learn', shows: { current: 'nav-more' } },
    { page: 'settings', flags: '→ settings/help_support (replace)', url: '/app/help', lands: '/app/settings/help_support', shows: { current: 'settings-nav-help_support' } },
    { page: 'notFound', url: '/app/unknown', shows: { testId: 'not-found-page' } },
    { page: 'reports', flags: 'a PAGE_ROUTES key no page renders', url: '/app/reports', shows: HOME, nav: 'reports' },
];

export const landing = (row: Row) => row.lands ?? row.url;
