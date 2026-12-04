import { useEffect } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { displayChatTitle } from '@/utils/chatTitle';
import { isMyTasksPath } from '@/utils/projectRoutes';
import { useLocation } from '../router/history';
import { settingsTabFromPath } from './settingsRoutes';

/**
 * The browser tab's title per page (WCAG 2.4.2): "Projects - Bee Flow", a
 * chat's own title inside a chat, a project's name inside a project. Every
 * route said "Bee Flow - AI", so a screen reader announced the same words on
 * every page and a row of tabs could not be told apart.
 */
const PRODUCT = 'Bee Flow';

export interface PageTitleInput {
    /** The page key of the address (authedApp/appRoutes PAGE_ROUTES). */
    currentPage: string;
    showSettings?: boolean;
    /** The address, which tells the Learning Center from the sections of Settings. */
    pathname?: string;
    /** The Agents page is open over the chat surface. */
    showMarketplace?: boolean;
    /** The section of Studio on screen ('approvals', 'agents', ...). */
    studioSection?: string | null;
    /** The open chat's title, or null on the home of a new chat. */
    chatTitle?: string | null;
    /** The agent the chat is with, named while its chat has no title yet. */
    agentName?: string | null;
    /** The open project's name, or null on the list of projects. */
    projectName?: string | null;
}

type Label = (t: TranslateFn) => string;

const PAGES: Readonly<Record<string, Label>> = {
    projects: (t) => t('page_shell.title.projects', 'Projects'),
    meetings: (t) => t('page_shell.title.meetings', 'Meetings'),
    meetingNotes: (t) => t('page_shell.title.meetings', 'Meetings'),
    documents: (t) => t('page_shell.title.documents', 'Documents'),
    cowork: (t) => t('page_shell.title.cowork', 'Cowork'),
    // More, and the pages behind it: each by its own name.
    toolbox: (t) => t('more_menu.title', 'More'),
    apps: (t) => t('toolbox.tab.apps', 'Applications'),
    forms: (t) => t('toolbox.tab.forms', 'Forms'),
    webpages: (t) => t('toolbox.tab.webpages', 'Webpages'),
    notFound: (t) => t('more_menu.not_found.tab', 'Page not found'),
    studio: (t) => t('page_shell.title.studio', 'Studio'),
    settings: (t) => t('page_shell.title.settings', 'Settings'),
    admin: (t) => t('page_shell.title.admin', 'Admin dashboard'),
    search: (t) => t('page_shell.title.search', 'Search'),
};

/**
 * Pages that set the title themselves: a running app names itself, the admin dashboard names the page on screen
 * (useAdminPageTitle), which only its lazy chunk knows.
 */
const OWN_TITLE = new Set(['appRun', 'formView', 'admin']);

/** What the tab says, or null for a page that names itself. */
export function pageTitle(input: PageTitleInput, t: TranslateFn): string | null {
    const { currentPage } = input;
    if (OWN_TITLE.has(currentPage)) return null;
    const part = pagePart(input, t);
    return part ? `${part} - ${PRODUCT}` : PRODUCT;
}

/** Tasks, or the open project by name; null on the projects list (the page's own name). */
function projectsPart(input: PageTitleInput, t: TranslateFn): string | null {
    if (isMyTasksPath(input.pathname)) return t('my_work.title', 'Tasks');
    return input.projectName || null;
}

function pagePart(input: PageTitleInput, t: TranslateFn): string {
    const { currentPage } = input;
    // The Learning Center is a place of its own, though its address is under Settings.
    if (input.showSettings) return settingsTabFromPath(input.pathname ?? null) === 'learning' ? t('more_menu.learning', 'Learning Center') : PAGES.settings(t);
    if (input.showMarketplace) return t('page_shell.title.agents', 'Agents');
    if (currentPage === 'studio' && input.studioSection === 'approvals') return t('page_shell.title.approvals', 'Approvals');
    if (currentPage === 'projects') {
        const name = projectsPart(input, t);
        if (name) return name;
    }
    const page = PAGES[currentPage];
    if (page) return page(t);
    // The chat surface: the open chat by its title, the home of a new chat as "New chat".
    if (currentPage === 'agents') return input.chatTitle?.trim() || input.agentName?.trim() || t('page_shell.title.new_chat', 'New chat');
    return '';
}

/** Keeps document.title in step with the page on screen. */
export function usePageTitle(input: PageTitleInput, t: TranslateFn): void {
    const { pathname } = useLocation();
    const title = pageTitle({ pathname, ...input }, t);
    useEffect(() => {
        if (title !== null) document.title = title;
    }, [title]);
}

/** The admin dashboard's title: the page on screen ("People - Admin dashboard - Bee Flow"), or the dashboard on its overview. */
export function adminPageTitle(pageName: string | null, t: TranslateFn): string {
    const dashboard = PAGES.admin(t);
    return pageName ? `${pageName} - ${dashboard} - ${PRODUCT}` : `${dashboard} - ${PRODUCT}`;
}

/** Keeps document.title on the admin page on screen (the hub leaves the admin pages to it, OWN_TITLE). */
export function useAdminPageTitle(pageName: string | null, t: TranslateFn): void {
    const title = adminPageTitle(pageName, t);
    useEffect(() => { document.title = title; }, [title]);
}

/** What the hub knows when it names the tab: the page, the open chat by id among the chats, the open project by id. */
export interface HubTitleInput extends Omit<PageTitleInput, 'studioSection' | 'chatTitle' | 'projectName'> {
    studioRoute?: { section?: string | null } | null;
    activeProjectId: string | null;
    projects: ReadonlyArray<{ id: string; name?: string | null }>;
    chats: ReadonlyArray<{ id: string; title?: unknown }>;
    openChatId: string | null;
}

/** usePageTitle for the hub: finds the open chat's title and the open project's name. */
export function useHubPageTitle(input: HubTitleInput, t: TranslateFn): void {
    const { studioRoute, activeProjectId, projects, chats, openChatId, ...page } = input;
    usePageTitle({
        ...page,
        studioSection: studioRoute?.section ?? null,
        projectName: activeProjectId ? projects.find(p => p.id === activeProjectId)?.name ?? null : null,
        chatTitle: openChatId ? displayChatTitle(chats.find(c => c.id === openChatId)?.title, t) : null,
    }, t);
}
