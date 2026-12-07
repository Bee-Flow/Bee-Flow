import { useMemo, useState } from 'react';
import type { Project } from '@/api/queries/projects';
import { projectErrorInfo } from '@/api/queries/projectErrors';
import { useWholeMeetingList } from '@/api/queries/meetingLibrary';
import { useProjectSidebarPins, useSetProjectSidebarPin } from '@/api/queries/projectSidebarPins';
import type { ActivePlace, MorePlace } from '@/authedApp/morePlaces';
import { toast } from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import {
    PINNED, SUBMENU, hasKind, hasLeaf, leafKey, renamed, shiftedGroup, shiftedLeaf, withGroup, withLeaf, withPinnedShift, withSubMenu, withoutGroup,
    withoutLeaf, withoutSubMenu, type MenuEntry, type MenuLayout, type MenuLeaf, type Where,
} from './menuLayout';
import { leafOfDrawn, menuView, type DrawnLeaf, type MenuSources, type MenuView } from './menuView';
import type { SidebarAgent } from './sidebarConversations';
import { useMenuLayout } from './useMenuLayout';

interface OwnMenuArgs {
    t: TranslateFn;
    places: readonly MorePlace[];
    /** The lists the menu already holds; the meetings are read here, while one of them is kept. */
    lists: Omit<MenuSources['lists'], 'meetings'>;
    links: MenuSources['links'];
    showProjects: boolean;
    projects: readonly Project[];
    agents: readonly SidebarAgent[];
    favorites: readonly string[];
    onToggleFavorite?: ((agentId: string) => void) | null;
    activeMore: ActivePlace | null;
    pathname: string;
    activeProjectId: string | null;
    activeAgentId: string | null;
}

type Named = Pick<MenuEntry, 'kind' | 'id'>;

/**
 * What a name is asked for: a new category or a new submenu in a part of the menu (with the item that goes in it),
 * or another name for one of the two.
 */
export type Naming =
    | { mode: 'new'; leaf?: MenuEntry }
    | { mode: 'new-menu'; where: Where; leaf?: MenuLeaf }
    | { mode: 'rename'; id: string; label: string; menu?: boolean };

export interface OwnMenu {
    layout: MenuLayout;
    view: MenuView;
    sources: MenuSources;
    /** In the menu now: a project by its pin, an agent by its heart, anything else by the layout. */
    isKept: (entry: Named) => boolean;
    /** Keeps the item at the end of `where` (Pinned without it); one already in the menu moves there. */
    keep: (entry: MenuEntry, where?: Where) => void;
    /** Out of the menu. A submenu goes alone: what was in it takes its place. */
    remove: (entry: Named) => void;
    shift: (leaf: DrawnLeaf, delta: -1 | 1) => void;
    /** Makes the category (with the item in it); its id, or null when the name is empty. */
    addGroup: (name: string, leaf?: MenuEntry) => string | null;
    /** Makes the submenu in `where` (with the item in it); its id, or null when the name is empty. */
    addSubMenu: (name: string, where: Where, leaf?: MenuLeaf) => string | null;
    /** Another name for a category or a submenu. */
    rename: (id: string, name: string) => void;
    removeGroup: (id: string) => void;
    shiftGroup: (id: string, delta: -1 | 1) => void;
    /** The dialog that asks a name, and the one that adds things to the menu (into `adding`). */
    naming: Naming | null;
    setNaming: (naming: Naming | null) => void;
    adding: Where | null;
    setAdding: (where: Where | null) => void;
    /** The admin pages are needed now: something is being added, or one of them is in the menu. */
    wantsAdminPages: boolean;
}

/**
 * A person's own menu in the sidebar: the layout, what it draws now, and every change to it. A project enters and
 * leaves the menu with its pin and an agent with its heart, so the project's card and the Agents page still say the
 * same as the menu; everything else is kept by the layout alone.
 */
export function useOwnMenu(a: OwnMenuArgs): OwnMenu {
    const { t } = a;
    const { layout, change } = useMenuLayout();
    const pinnedProjectIds = useProjectSidebarPins(a.showProjects);
    const setPin = useSetProjectSidebarPin();
    const [naming, setNaming] = useState<Naming | null>(null);
    const [adding, setAdding] = useState<Where | null>(null);

    const meetings = useWholeMeetingList(hasKind(layout, 'meeting') && a.places.some((place) => place.id === 'meetings'));
    const sources: MenuSources = useMemo(() => ({
        places: a.places, showProjects: a.showProjects, projects: a.projects, pinnedProjectIds, agents: a.agents, favorites: a.favorites,
        lists: { ...a.lists, meetings }, links: a.links,
    }), [a.places, a.showProjects, a.projects, pinnedProjectIds, a.agents, a.favorites, a.lists, meetings, a.links]);
    const view = useMemo(
        () => menuView(layout, sources, { activeMore: a.activeMore, pathname: a.pathname, activeProjectId: a.activeProjectId, activeAgentId: a.activeAgentId }),
        [layout, sources, a.activeMore, a.pathname, a.activeProjectId, a.activeAgentId],
    );

    const isPinned = (entry: Named) => entry.kind === 'project' && pinnedProjectIds.includes(entry.id);
    const isFavourite = (entry: Named) => entry.kind === 'agent' && a.favorites.includes(entry.id);
    const isKept: OwnMenu['isKept'] = (entry) => {
        if (entry.kind === 'project') return isPinned(entry);
        if (entry.kind === 'agent') return isFavourite(entry);
        return hasLeaf(layout, leafKey(entry));
    };
    const pinProject = (projectId: string, pinned: boolean) => setPin.mutate({ projectId, pinned }, {
        onError: (failure) => {
            // The pin was refused: the project is not in the menu after all.
            if (pinned) change((now) => withoutLeaf(now, `project:${projectId}`));
            toast.error(projectErrorInfo(failure).code !== 'pin_limit'
                ? t('shell.pinned_change_failed', 'Could not change what is pinned. Try again.')
                : t('shell.pinned_limit', 'Could not pin this project. You can pin at most 20; unpin one first.'));
        },
    });
    const keep: OwnMenu['keep'] = (entry, where = PINNED) => {
        if (entry.kind === 'project' && !isPinned(entry)) pinProject(entry.id, true);
        if (entry.kind === 'agent' && !isFavourite(entry)) a.onToggleFavorite?.(entry.id);
        change((now) => withLeaf(now, entry, where));
    };
    const remove: OwnMenu['remove'] = (entry) => {
        if (entry.kind === SUBMENU) { change((now) => withoutSubMenu(now, entry.id)); return; }
        if (isPinned(entry)) pinProject(entry.id, false);
        if (isFavourite(entry)) a.onToggleFavorite?.(entry.id);
        change((now) => withoutLeaf(now, leafKey(entry)));
    };
    // Pinned also draws projects and agents the layout never placed, and may keep things this device does not draw:
    // a row there moves among the rows drawn, and the order is written down.
    const shift: OwnMenu['shift'] = (leaf, delta) => change((now) => (leaf.where === PINNED
        ? withPinnedShift(now, view.pinned.map(leafOfDrawn), leafKey(leaf), delta)
        : shiftedLeaf(now, leafKey(leaf), delta)));
    const addGroup: OwnMenu['addGroup'] = (name, leaf) => {
        const planned = withGroup(layout, name);
        if (!planned) return null;
        // A project or an agent that is not in the menu yet gets its pin or its heart first.
        if (leaf) keep(leaf, PINNED);
        change((now) => {
            const made = withGroup(now, name);
            if (!made) return now;
            return leaf ? withLeaf(made.layout, leaf, made.id) : made.layout;
        });
        return planned.id;
    };
    const addSubMenu: OwnMenu['addSubMenu'] = (name, where, leaf) => {
        const planned = withSubMenu(layout, name, where);
        if (!planned) return null;
        if (leaf) keep(leaf, PINNED);
        change((now) => {
            const made = withSubMenu(now, name, where);
            if (!made) return now;
            return leaf ? withLeaf(made.layout, leaf, made.id) : made.layout;
        });
        return planned.id;
    };
    return {
        layout, view, sources, isKept, keep, remove, shift, addGroup, addSubMenu,
        rename: (id, name) => change((now) => renamed(now, id, name)),
        removeGroup: (id) => change((now) => withoutGroup(now, id)),
        shiftGroup: (id, delta) => change((now) => shiftedGroup(now, id, delta)),
        naming, setNaming, adding, setAdding,
        wantsAdminPages: adding !== null || hasKind(layout, 'admin'),
    };
}
