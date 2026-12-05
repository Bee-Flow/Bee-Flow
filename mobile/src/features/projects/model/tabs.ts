/**
 * The sections of one Solution's object screen.
 *
 * The web's SolutionDetail tabs, in its order (Content, Check, Versions,
 * Installs, Flow, Overview), and the collaboration half the web keeps on its
 * project page (Tasks, Chats, Members, Activity) — on a phone they are one
 * object, so one tab strip.
 *
 * Tasks, Library and Meetings are shown for a team project only: a Studio
 * Solution holds no tasks (the server answers 409 for one), no documents and
 * no meeting notes.
 *
 * Versions and Installs are shown only to the owner on a plan with Blueprint
 * packaging: both routes are owner-only and licence-gated, so for anyone else
 * the tab could only ever say "could not be read".
 */

export const SOLUTION_TABS = ['content', 'tasks', 'library', 'meetings', 'control', 'versions', 'installs', 'flow', 'overview', 'chats', 'members', 'activity'] as const;

export type SolutionTab = (typeof SOLUTION_TABS)[number];

export function isSolutionTab(value: unknown): value is SolutionTab {
    return typeof value === 'string' && (SOLUTION_TABS as readonly string[]).includes(value);
}

const TEAM_TABS: readonly SolutionTab[] = ['tasks', 'library', 'meetings'];

export function visibleTabs({ isOwner, packaging, team = false }: { isOwner: boolean; packaging: boolean; team?: boolean }): SolutionTab[] {
    const history = isOwner && packaging;
    return SOLUTION_TABS.filter((tab) => {
        if (tab === 'versions' || tab === 'installs') return history;
        return TEAM_TABS.includes(tab) ? team : true;
    });
}

/** The tab to show: the one asked for when it is visible, else Content. */
export function activeTab(wanted: SolutionTab, visible: readonly SolutionTab[]): SolutionTab {
    return visible.includes(wanted) ? wanted : 'content';
}
