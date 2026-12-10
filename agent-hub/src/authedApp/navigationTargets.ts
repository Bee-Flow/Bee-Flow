import {
    MOBILE_ALLOWED_PAGES,
    PAGE_ROUTES,
    isApprovalsStudioPath,
    isPageAllowedOnMobile,
    matchAppRoute,
    mobilePageKey,
} from './appRoutes';
import { documentRoutePath } from './urlParsers';
import { applyLegacyChatsAddress, isLegacyChatsAddress } from '../components/shell/sidebar/chatListFilter';
import { isProjectsPage, projectRouteFromPage } from './projectNavigation';
import { orgLicensePage } from './settingsRoutes';
import { parseStudioQuery, sectionFromRaw, segmentForSection } from '../components/admin/Studio/studioRoutes';
import { projectRoutePath } from '../utils/projectRoutes';

/**
 * The page names the app's 180 `onNavigate` call sites speak ('studio/agents',
 * 'admin/ai-config', 'agentDesigner:<id>', 'cowork/<id>', …), each resolved to
 * the one address of that page plus the history.state pages read back. The
 * page itself is then derived from the address (useAppRoute), so this is the
 * only place a page name is turned into a move.
 */
export interface NavigationTarget {
    path: string;
    state: Record<string, unknown>;
    replace: boolean;
}

export interface NavigationContextInfo {
    isMobile: boolean;
    isConsumerAccount: boolean;
    /** The address the app is at when the call is made. */
    currentPathname: string;
}

interface Options { replace?: boolean }

const target = (path: string, state: Record<string, unknown>, replace = false): NavigationTarget => ({ path, state, replace });

/** A phone may open this page, as the allow-list and the approvals slice of Studio say. */
function allowedOnPhone(page: string): boolean {
    if (page.startsWith('/')) {
        const { page: key } = matchAppRoute(page);
        return MOBILE_ALLOWED_PAGES.has(key) || (key === 'studio' && isApprovalsStudioPath(page));
    }
    return isPageAllowedOnMobile(mobilePageKey(page));
}

function withId(page: string, head: string): string | null {
    return page.startsWith(`${head}:`) ? page.slice(head.length + 1) : null;
}

function studioTarget(page: string, replace: boolean): NavigationTarget {
    // Split off the query FIRST: ?view/run/step is builder state and must not
    // be chopped up by the path split below.
    const qIndex = page.indexOf('?');
    const pagePath = qIndex >= 0 ? page.slice(0, qIndex) : page;
    const search = qIndex >= 0 ? page.slice(qIndex) : '';
    // 'studio:agents:<id>' and 'studio/agents/<id>' are the same address.
    const parts = pagePath.replace(/^studio[/:]?/, '').split(/[/:]/).filter(Boolean);
    const section = sectionFromRaw(parts[0] || 'agents');
    const rest = parts.slice(1).join('/');
    const segment = segmentForSection(section);
    // Approvals is a place of its own (/app/approvals), rendered by Studio's section of that name.
    const path = `${segment === 'approvals' ? '/app' : '/app/studio'}/${segment}${rest ? `/${rest}` : ''}${search}`;
    // `beeflowRunOpen` lets the runs panel prefer history.back() when closing
    // a run IT pushed, so Back stays symmetric.
    return target(path, { page: 'studio', beeflowRunOpen: parseStudioQuery(search).runId || null }, replace);
}

type Resolver = (page: string, replace: boolean, ctx: NavigationContextInfo) => NavigationTarget | null;

const idOf = (page: string, head: string) => (page.startsWith(`${head}/`) ? page.slice(head.length + 1) : null);
const isPage = (page: string, head: string) => page === head || page.startsWith(`${head}/`);

/**
 * Meetings, under every name the app has used for it: 'meetings[/<id>]', the
 * old page keys, and the Studio form ('studio/meeting-notes/<id>',
 * 'studio:meetingNotes:<id>') that older callers and the meeting page write.
 */
function meetingsTarget(page: string, replace: boolean): NavigationTarget | null {
    const studioForm = /^studio[/:](meeting-notes|meetingNotes)(?=$|[/:])/.exec(page);
    const head = studioForm ? studioForm[0] : ['meetings', 'meetingNotes', 'meeting-notes'].find((h) => isPage(page, h) || page.startsWith(`${h}:`));
    if (!head) return null;
    const id = page.slice(head.length).split(/[/:?]/).filter(Boolean)[0] || null;
    return target(id ? `/app/meetings/${id}` : '/app/meetings', { page: 'meetings' }, replace);
}

/**
 * Webpages to open, in Apps: 'webpages[/<id>]'. The Studio form ('studio/webpages/<id>') is Studio's own Webpages
 * section, where pages are made and changed: studioTarget takes it.
 */
function webpagesTarget(page: string, replace: boolean): NavigationTarget | null {
    const head = isPage(page, 'webpages') ? 'webpages' : null;
    if (!head) return null;
    const id = page.slice(head.length).split(/[/:?]/).filter(Boolean)[0] || null;
    return target(id ? `/app/apps/webpages/${id}` : '/app/apps/webpages', { page: 'webpages' }, replace);
}

/** The page names, in the order the old navigateToPage tried them, so every alias keeps landing where it did. */
const RESOLVERS: readonly Resolver[] = [
    // The old Chats address: there is no such page. The chat list in the sidebar is the history, and an
    // ?agent=<id> on the address becomes its agent filter ("Chats with this agent"); the move is to the home.
    (page, replace) => {
        if (page !== 'chats' && !isLegacyChatsAddress(page)) return null;
        applyLegacyChatsAddress(page.includes('?') ? page.slice(page.indexOf('?')) : '');
        return target('/app', {}, replace);
    },
    // An address rather than a page name: go there as is.
    (page, replace) => (page.startsWith('/') ? target(page, { page: matchAppRoute(page).page }, replace) : null),
    (page, replace) => {
        if (!isProjectsPage(page)) return null;
        const route = projectRouteFromPage(page);
        return target(projectRoutePath(route.projectId, route.tab, route.sub), { page: 'projects', projectId: route.projectId }, replace);
    },
    // Tasks: 'tasks', or 'tasks/<view>[/<task>]'. It is the projects page, which shows my tasks at this address.
    (page, replace) => (page === 'tasks' || page.startsWith('tasks/') ? target(`/app/${page}`, { page: 'projects', projectId: null }, replace) : null),
    (page) => (page === '/' || page === 'home' ? target('/app', {}) : null),
    meetingsTarget,
    webpagesTarget,
    (page, replace) => {
        if (page !== 'agentDesignerAdvanced' && !page.startsWith('agentDesignerAdvanced:')) return null;
        const agentId = withId(page, 'agentDesignerAdvanced');
        return target(agentId ? `/app/agent-designer-advanced/${agentId}` : '/app/agent-designer-advanced', { page: 'agentDesignerAdvanced' }, replace);
    },
    (page, replace) => (isPage(page, 'studio') || page.startsWith('studio:') ? studioTarget(page, replace) : null),
    (page, replace) => (page === 'agentWizard' ? target('/app/agent-wizard', { page: 'agentWizard' }, replace) : null),
    (page, replace) => {
        if (page !== 'agentDesigner' && !page.startsWith('agentDesigner:')) return null;
        const agentId = withId(page, 'agentDesigner');
        // Without an agent the editor is Studio's agents section (the same
        // forward a cold load of /app/agent-designer makes).
        return agentId ? target(`/app/agent-designer/${agentId}`, { page: 'agentDesigner' }, replace) : studioTarget('studio/agents', replace);
    },
    // The old standalone automations page key: Automations live in Studio.
    (page, replace) => {
        if (page !== 'aiTasks' && !page.startsWith('aiTasks:')) return null;
        const id = withId(page, 'aiTasks');
        return studioTarget(id ? `studio/automations/${id}` : 'studio/automations', replace);
    },
    // The Learning Center ('learn[/<course>]'; 'settings/learning[/<course>]' is its old name): its own page (pages/learn) at /app/learn, in the Settings shell.
    (page, replace) => {
        const rest = isPage(page, 'learn') ? page.slice('learn'.length) : isPage(page, 'settings/learning') ? page.slice('settings/learning'.length) : null;
        return rest === null ? null : target(`/app/learn${rest}`, { page: 'settings' }, replace);
    },
    (page, replace) => (isPage(page, 'settings') ? target(`/app/settings${page.slice('settings'.length)}`, { page: 'settings' }, replace) : null),
    // Admin sub-paths ('admin/ai-config', 'admin/security/sso') keep their
    // query: the Compliance Center hands over its header tab in it.
    (page, replace) => (page.startsWith('admin') ? target(`/app/admin${page.slice('admin'.length)}`, { page: 'admin' }, replace) : null),
    (page, replace) => (page === 'orgSettings' || page.startsWith('org-settings')
        ? target(`/app/${page === 'orgSettings' ? 'org-settings' : page}`, { page: 'orgSettings' }, replace)
        : null),
    // The library at a place in it: 'documents?folder=<id>' (pages/documents/library/libraryPlace).
    (page, replace) => (page.startsWith('documents?') ? target(`/app/${page}`, { page: 'documents' }, replace) : null),
    (page, replace) => (isPage(page, 'documents') ? target(documentRoutePath(idOf(page, 'documents')), { page: 'documents' }, replace) : null),
    // 'notebooks' opens the library in Studio → Documents; 'notebooks/<id>' that notebook.
    (page, replace) => {
        if (!isPage(page, 'notebooks')) return null;
        const notebookId = idOf(page, 'notebooks');
        return studioTarget(notebookId ? `studio/documents/notebook/${notebookId}` : 'studio/documents', replace);
    },
    (page, replace) => {
        if (!isPage(page, 'cowork')) return null;
        // 'cowork/<segment>' is a page of Cowork: a task by its id, or one of
        // its other pages by name (preferences, teamwork, templates,
        // admin-rules; components/cowork/coworkSheetPanels.ts). A page is a
        // destination, so opening one pushes, from the Cowork home too: Back
        // returns to the home.
        const coworkId = idOf(page, 'cowork');
        return target(coworkId ? `/app/cowork/${coworkId}` : '/app/cowork', { page: 'cowork', coworkId }, replace);
    },
    (page, replace) => (page.startsWith('forms/') ? target(`/app/forms/${page.slice('forms/'.length)}`, { page: 'formView' }, replace) : null),
    (page, replace) => (page.startsWith('apps/') ? target(`/app/apps/${page.slice('apps/'.length)}`, { page: 'appRun' }, replace) : null),
];

/** The move a page name asks for. */
export function resolveNavigationTarget(page: string, { replace = false }: Options, ctx: NavigationContextInfo): NavigationTarget {
    // The plan page of this account: Settings for a personal account, the
    // dashboard's licence page for an organisation (Settings on a phone).
    // Resolved ahead of the phone gate, which judges the page it resolves to.
    if (page === 'billing') {
        return resolveNavigationTarget(ctx.isConsumerAccount ? 'settings/account/license' : orgLicensePage(ctx.isMobile), { replace }, ctx);
    }
    // Mobile access control: on phones, any destination that is not chat or
    // user-settings bounces to the app home.
    if (ctx.isMobile && !allowedOnPhone(page)) return target('/app', { page: 'agents' });
    for (const resolve of RESOLVERS) {
        const hit = resolve(page, replace, ctx);
        if (hit) return hit;
    }
    return target(PAGE_ROUTES[page] || '/', { page }, replace);
}
