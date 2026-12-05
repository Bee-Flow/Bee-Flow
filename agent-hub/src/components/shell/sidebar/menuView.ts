// What the menu draws of a person's own layout (menuLayout.ts): each kept item with its current name, where it
// opens and whether it is where you are. Every item is looked up in a list of what this person may open (their
// places, projects, agents, published things, Studio sections, admin pages): what is not in its list is not drawn. A project is in the menu while it is pinned and an agent while it is a
// favourite (their pin and their heart are kept elsewhere); the layout only says where they sit, and one it does
// not place is drawn in Pinned. Something this person can no longer open is not drawn.
import type { LucideIcon } from 'lucide-react';
import type { Project } from '@/api/queries/projects';
import type { ActivePlace, MorePlace } from '@/authedApp/morePlaces';
import type { NamedThing } from '@/authedApp/useMoreAccess';
import type { SidebarAgent } from './sidebarConversations';
import { PINNED, SUBMENU, TOP, isSubMenu, leafKey, type LeafKind, type MenuEntry, type MenuLayout, type MenuLeaf, type Where } from './menuLayout';

/** The kinds of one thing a place's list holds, and the place they belong to. */
const THING_PLACE = { app: 'apps', form: 'forms', webpage: 'webpages', meeting: 'meetings' } as const;
export type ThingKind = keyof typeof THING_PLACE;
export type ListPlaceId = typeof THING_PLACE[ThingKind];
export const PLACE_THING: Readonly<Record<ListPlaceId, ThingKind>> = { apps: 'app', forms: 'form', webpages: 'webpage', meetings: 'meeting' };

const isListPlace = (id: string): id is ListPlaceId => id in PLACE_THING;

/** The page name the app's navigation takes for one thing, and its address. */
export const THING_PAGE: Readonly<Record<ThingKind, (id: string) => string>> = {
    app: (id) => `apps/${id}`,
    form: (id) => `forms/${id}`,
    webpage: (id) => `webpages/${id}`,
    meeting: (id) => `meetings/${id}`,
};
const THING_HREF: Readonly<Record<ThingKind, (id: string) => string>> = {
    app: (id) => `/app/apps/${id}`,
    form: (id) => `/app/forms/${id}`,
    webpage: (id) => `/app/apps/webpages/${id}`,
    meeting: (id) => `/app/meetings/${id}`,
};

export const nameOfThing = (thing: NamedThing): string => thing.name || thing.title || '';

export interface MenuSources {
    places: readonly MorePlace[];
    /** Projects are a place for this person: only then are pinned projects drawn. */
    showProjects: boolean;
    projects: readonly Project[];
    /** The pinned projects, oldest pin first. */
    pinnedProjectIds: readonly string[];
    agents: readonly SidebarAgent[];
    /** The favourite agents, in favourite order. */
    favorites: readonly string[];
    /**
     * The lists behind More; null while one has not answered (a kept item then wears the name it was kept with).
     * The meetings are read only while one is kept, and are null when this person has more than one request holds.
     */
    lists: { apps: readonly NamedThing[] | null; forms: readonly NamedThing[] | null; webpages: readonly NamedThing[] | null; meetings: readonly NamedThing[] | null };
    /**
     * The sections of Studio and the pages of the admin dashboard this person may open (none without that right).
     * The admin pages are read when they are needed: null until then.
     */
    links: { studio: readonly MenuLink[]; admin: readonly MenuLink[] | null };
}

/** A section of Studio or a page of the admin dashboard, as the menu draws it. */
export interface MenuLink {
    id: string;
    label: string;
    Icon?: LucideIcon;
    page: string;
}
export type LinkKind = keyof MenuSources['links'];

export interface MenuScreen {
    /** The place of More on screen. */
    activeMore: ActivePlace | null;
    pathname: string;
    activeProjectId: string | null;
    activeAgentId: string | null;
}

export interface DrawnLeaf {
    key: string;
    kind: LeafKind | typeof SUBMENU;
    id: string;
    label: string;
    where: Where;
    active: boolean;
    place?: MorePlace;
    project?: Project;
    agent?: SidebarAgent;
    /** The page name the app's navigation takes (places and things; a project and an agent open through the hub). */
    page?: string;
    /** A place that holds many things: its row opens their list. */
    list?: ListPlaceId;
    /** The icon of a Studio section or an admin page. */
    Icon?: LucideIcon;
    /** A submenu: what is in it, drawn under its row while it is unfolded. */
    children?: DrawnLeaf[];
}

export interface DrawnGroup {
    id: string;
    label: string;
    items: DrawnLeaf[];
}

export interface MenuView {
    top: DrawnLeaf[];
    pinned: DrawnLeaf[];
    groups: DrawnGroup[];
    /** More is lit: a place behind it is on screen and no row of the person's own is. */
    moreLit: boolean;
    /** A kept place of More, or one thing of such a place, is lit: then no fixed place of the menu is. */
    ownPlaceLit: boolean;
}

type Draft = Omit<DrawnLeaf, 'where' | 'active' | 'key' | 'children'>;
type Placed = Draft & { where: Where; children?: Placed[] };

function thingDraft(leaf: MenuLeaf, kind: ThingKind, sources: MenuSources): Draft | null {
    const placeId = THING_PLACE[kind];
    // Its place is gone for this person (a licence, a right): so is the thing.
    if (!sources.places.some((place) => place.id === placeId)) return null;
    const list = sources.lists[placeId];
    const found = list?.find((row) => String(row.id) === leaf.id);
    // The list answered and the thing is not in it: unpublished, deleted, or no longer shared with this person.
    if (list && !found) return null;
    const label = (found && nameOfThing(found)) || leaf.label || '';
    return label ? { kind, id: leaf.id, label, page: THING_PAGE[kind](leaf.id) } : null;
}

function linkDraft(leaf: MenuLeaf, kind: LinkKind, list: readonly MenuLink[] | null): Draft | null {
    const found = list?.find((link) => link.id === leaf.id);
    // The list answered and it is not in it: not this person's to open (any more).
    if (list && !found) return null;
    const label = found?.label || leaf.label || '';
    return label ? { kind, id: leaf.id, label, page: found?.page ?? `${kind}/${leaf.id}`, Icon: found?.Icon } : null;
}

function draftOf(leaf: MenuLeaf, sources: MenuSources): Draft | null {
    if (leaf.kind === 'studio' || leaf.kind === 'admin') return linkDraft(leaf, leaf.kind, sources.links[leaf.kind]);
    if (leaf.kind === 'place') {
        const place = sources.places.find((known) => known.id === leaf.id);
        return place ? { kind: 'place', id: leaf.id, label: place.label, place, page: place.page, list: place.list && isListPlace(place.id) ? place.id : undefined } : null;
    }
    if (leaf.kind === 'project') {
        const project = sources.showProjects && sources.pinnedProjectIds.includes(leaf.id) ? sources.projects.find((known) => known.id === leaf.id) : undefined;
        return project ? { kind: 'project', id: leaf.id, label: project.name, project } : null;
    }
    if (leaf.kind === 'agent') {
        const agent = sources.favorites.includes(leaf.id) ? sources.agents.find((known) => known.id === leaf.id) : undefined;
        return agent ? { kind: 'agent', id: leaf.id, label: agent.name || '', agent } : null;
    }
    return thingDraft(leaf, leaf.kind, sources);
}

/** The one thing on screen (an app, a form, a webpage, a meeting), as an item key; null when the address is none. */
function thingOnScreen(pathname: string): string | null {
    for (const kind of Object.keys(THING_HREF) as ThingKind[]) {
        const base = THING_HREF[kind]('');
        if (!pathname.startsWith(base)) continue;
        const id = pathname.slice(base.length).split('/')[0];
        // /app/apps/list and /app/apps/webpages are places, not an app.
        if (id && !(kind === 'app' && (id === 'list' || id === 'webpages'))) return leafKey({ kind, id });
    }
    return null;
}

/** The key of the row that is lit, of the rows drawn; null when none of them is where you are. */
function litKey(drawn: readonly Draft[], screen: MenuScreen): string | null {
    const has = (key: string) => drawn.some((leaf) => leafKey(leaf) === key);
    const thing = thingOnScreen(screen.pathname);
    if (thing && has(thing)) return thing;
    if (screen.activeProjectId && has(`project:${screen.activeProjectId}`)) return `project:${screen.activeProjectId}`;
    if (screen.activeAgentId && has(`agent:${screen.activeAgentId}`)) return `agent:${screen.activeAgentId}`;
    const place = screen.activeMore && screen.activeMore !== 'overview' ? `place:${screen.activeMore}` : null;
    return place && has(place) ? place : null;
}

/** What the menu draws: the kept items that still exist for this person, where they sit, and the one that is lit. */
export function menuView(layout: MenuLayout, sources: MenuSources, screen: MenuScreen): MenuView {
    const placed = new Set<string>();
    const resolve = (entries: readonly MenuEntry[], where: Where): Placed[] => entries.flatMap((entry): Placed[] => {
        if (isSubMenu(entry)) return [{ kind: SUBMENU, id: entry.id, label: entry.label, where, children: resolve(entry.items, entry.id) }];
        placed.add(leafKey(entry));
        const draft = draftOf(entry, sources);
        return draft ? [{ ...draft, where }] : [];
    });
    const top = resolve(layout.top, TOP);
    const groups = layout.groups.map((group) => ({ id: group.id, label: group.label, items: resolve(group.items, group.id) }));
    const pinned = resolve(layout.pinned, PINNED);
    // Pinned projects and favourite agents the layout does not place: in Pinned, projects first.
    const loose: MenuLeaf[] = [
        ...(sources.showProjects ? sources.pinnedProjectIds.map((id) => ({ kind: 'project' as const, id })) : []),
        ...sources.favorites.map((id) => ({ kind: 'agent' as const, id })),
    ].filter((leaf) => !placed.has(leafKey(leaf)));
    pinned.push(...resolve(loose, PINNED));

    const drawn = [...top, ...pinned, ...groups.flatMap((group) => group.items)];
    const lit = litKey(drawn.flatMap((entry) => [entry, ...(entry.children ?? [])]), screen);
    const finish = (leaf: Placed): DrawnLeaf => ({ ...leaf, key: leafKey(leaf), active: leafKey(leaf) === lit, children: leaf.children?.map(finish) });
    return {
        top: top.map(finish),
        pinned: pinned.map(finish),
        groups: groups.map((group) => ({ ...group, items: group.items.map(finish) })),
        moreLit: lit === null && screen.activeMore !== null,
        ownPlaceLit: lit !== null && !lit.startsWith('project:') && !lit.startsWith('agent:'),
    };
}

/** The item as the layout stores it: its kind, its id and the name it has now. */
export function leafOfDrawn(leaf: Pick<DrawnLeaf, 'kind' | 'id' | 'label'>): MenuEntry {
    // A submenu is named by its id: the layout holds what is in it.
    if (leaf.kind === SUBMENU) return { kind: SUBMENU, id: leaf.id, label: leaf.label, items: [] };
    return leaf.kind === 'place' ? { kind: leaf.kind, id: leaf.id } : { kind: leaf.kind, id: leaf.id, label: leaf.label };
}
