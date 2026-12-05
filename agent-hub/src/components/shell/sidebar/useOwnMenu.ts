import { useMemo, useState } from 'react';
import type { Project } from '@/api/queries/projects';
import { projectErrorInfo } from '@/api/queries/projectErrors';
import { useProjectSidebarPins, useSetProjectSidebarPin } from '@/api/queries/projectSidebarPins';
import type { ActivePlace, MorePlace } from '@/authedApp/morePlaces';
import { toast } from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import {
    PINNED, hasLeaf, leafKey, renamedGroup, shiftedGroup, shiftedLeaf, withGroup, withLeaf, withPinnedOrder, withoutGroup, withoutLeaf,
    type MenuLayout, type MenuLeaf, type Where,
} from './menuLayout';
import { leafOfDrawn, menuView, type DrawnLeaf, type MenuSources, type MenuView } from './menuView';
import type { SidebarAgent } from './sidebarConversations';
import { useMenuLayout } from './useMenuLayout';

interface OwnMenuArgs {
    t: TranslateFn;
    places: readonly MorePlace[];
    lists: MenuSources['lists'];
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

/** What a name is asked for: a new category (with the item that goes in it), or another name for one. */
export type Naming = { mode: 'new'; leaf?: MenuLeaf } | { mode: 'rename'; id: string; label: string };

export interface OwnMenu {
    layout: MenuLayout;
    view: MenuView;
    sources: MenuSources;
    /** In the menu now: a place or a thing by the layout, a project by its pin, an agent by its heart. */
    isKept: (leaf: Pick<MenuLeaf, 'kind' | 'id'>) => boolean;
    /** Keeps the item at the end of `where` (Pinned without it); one already in the menu moves there. */
    keep: (leaf: MenuLeaf, where?: Where) => void;
    remove: (leaf: Pick<MenuLeaf, 'kind' | 'id'>) => void;
    shift: (leaf: DrawnLeaf, delta: -1 | 1) => void;
    /** Makes the category (with the item in it); its id, or null when the name is empty. */
    addGroup: (name: string, leaf?: MenuLeaf) => string | null;
    renameGroup: (id: string, name: string) => void;
    removeGroup: (id: string) => void;
    shiftGroup: (id: string, delta: -1 | 1) => void;
    /** The dialog that asks a category's name, and the one that adds things to the menu (into `adding`). */
    naming: Naming | null;
    setNaming: (naming: Naming | null) => void;
    adding: Where | null;
    setAdding: (where: Where | null) => void;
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

    const sources: MenuSources = useMemo(() => ({
        places: a.places, showProjects: a.showProjects, projects: a.projects, pinnedProjectIds, agents: a.agents, favorites: a.favorites, lists: a.lists,
    }), [a.places, a.showProjects, a.projects, pinnedProjectIds, a.agents, a.favorites, a.lists]);
    const view = useMemo(
        () => menuView(layout, sources, { activeMore: a.activeMore, pathname: a.pathname, activeProjectId: a.activeProjectId, activeAgentId: a.activeAgentId }),
        [layout, sources, a.activeMore, a.pathname, a.activeProjectId, a.activeAgentId],
    );

    const isKept: OwnMenu['isKept'] = (leaf) => {
        if (leaf.kind === 'project') return pinnedProjectIds.includes(leaf.id);
        if (leaf.kind === 'agent') return a.favorites.includes(leaf.id);
        return hasLeaf(layout, leafKey(leaf));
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
    const keep: OwnMenu['keep'] = (leaf, where = PINNED) => {
        if (leaf.kind === 'project' && !pinnedProjectIds.includes(leaf.id)) pinProject(leaf.id, true);
        if (leaf.kind === 'agent' && !a.favorites.includes(leaf.id)) a.onToggleFavorite?.(leaf.id);
        change((now) => withLeaf(now, leaf, where));
    };
    const remove: OwnMenu['remove'] = (leaf) => {
        if (leaf.kind === 'project' && pinnedProjectIds.includes(leaf.id)) pinProject(leaf.id, false);
        if (leaf.kind === 'agent' && a.favorites.includes(leaf.id)) a.onToggleFavorite?.(leaf.id);
        change((now) => withoutLeaf(now, leafKey(leaf)));
    };
    const shift: OwnMenu['shift'] = (leaf, delta) => change((now) => {
        // Pinned also draws projects and agents the layout never placed: their order is written down first.
        const base = leaf.where === PINNED ? withPinnedOrder(now, view.pinned.map(leafOfDrawn)) : now;
        return shiftedLeaf(base, leafKey(leaf), delta);
    });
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
    return {
        layout, view, sources, isKept, keep, remove, shift, addGroup,
        renameGroup: (id, name) => change((now) => renamedGroup(now, id, name)),
        removeGroup: (id) => change((now) => withoutGroup(now, id)),
        shiftGroup: (id, delta) => change((now) => shiftedGroup(now, id, delta)),
        naming, setNaming, adding, setAdding,
    };
}
