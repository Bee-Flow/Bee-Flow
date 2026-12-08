import { describe, expect, it } from 'vitest';
import {
    EMPTY_LAYOUT, PINNED, TOP, hasKind, keptPlaceIds, layoutFromPins, layoutOf, renamed, shiftedGroup, shiftedLeaf, subMenus, whereIs, withGroup, withLeaf,
    withPinnedOrder, withPinnedShift, withSubMenu, withoutGroup, withoutLeaf, withoutSubMenu, type MenuLayout, type SubMenu,
} from './menuLayout';

/** A person's own menu as data: what is kept where, and every way it changes. */
const tasks = { kind: 'place' as const, id: 'tasks' };
const apps = { kind: 'place' as const, id: 'apps' };
const project = { kind: 'project' as const, id: 'p1', label: 'Launch' };
const hours = { kind: 'app' as const, id: 'a1', label: 'Hours' };
const withHandy = (): { layout: MenuLayout; id: string } => withGroup(EMPTY_LAYOUT, ' Handy ')!;

describe('reading a stored menu', () => {
    it('keeps what it knows, every item once (its first place wins)', () => {
        const stored = {
            top: [tasks, { kind: 'place', id: 'admin' }, { kind: 'chat', id: 'c1' }, tasks, 3, null],
            pinned: [project, tasks],
            groups: [{ id: 'g1', label: ' Handy ', items: [hours, project] }, { id: 'g1', label: 'Twice', items: [] }, { id: 'top', label: 'Reserved', items: [] }, { id: 'g2', label: ' ', items: [] }],
        };
        // The menu is read as it is drawn: directly in the menu, the categories, then Pinned.
        expect(layoutOf(stored)).toEqual({ top: [tasks], pinned: [], groups: [{ id: 'g1', label: 'Handy', items: [hours, project] }] });
    });

    it('is no menu when the value is not one', () => {
        expect(layoutOf(null)).toBeNull();
        expect(layoutOf(['apps'])).toBeNull();
        expect(layoutOf({ top: [], pinned: [] })).toBeNull();
    });

    it('starts someone who only kept places of More with those, directly in the menu', () => {
        expect(layoutFromPins(['apps', 'help', 'apps', 'tasks', 3])).toEqual({ top: [apps, tasks], pinned: [], groups: [] });
    });
});

describe('keeping, moving and taking out', () => {
    it('keeps an item at the end of a part of the menu, and moves one that is already kept', () => {
        const handy = withHandy();
        let layout = withLeaf(handy.layout, tasks, TOP);
        layout = withLeaf(layout, apps, TOP);
        expect(layout.top).toEqual([tasks, apps]);
        layout = withLeaf(layout, tasks, handy.id);
        expect(layout.top).toEqual([apps]);
        expect(layout.groups[0].items).toEqual([tasks]);
        expect(whereIs(layout, 'place:tasks')).toBe(handy.id);
        expect(keptPlaceIds(layout)).toEqual(['apps', 'tasks']);
    });

    it('puts an item for a category that is gone under Pinned', () => {
        expect(withLeaf(EMPTY_LAYOUT, hours, 'gone').pinned).toEqual([hours]);
    });

    it('takes an item out wherever it was', () => {
        const layout = withLeaf(withLeaf(EMPTY_LAYOUT, tasks, TOP), hours, PINNED);
        expect(withoutLeaf(layout, 'app:a1')).toEqual({ top: [tasks], pinned: [], groups: [] });
        expect(whereIs(withoutLeaf(layout, 'place:tasks'), 'place:tasks')).toBeNull();
    });

    it('moves an item one up or down among its neighbours, and not past the ends', () => {
        const layout = withLeaf(withLeaf(withLeaf(EMPTY_LAYOUT, tasks, TOP), apps, TOP), hours, TOP);
        expect(shiftedLeaf(layout, 'app:a1', -1).top).toEqual([tasks, hours, apps]);
        expect(shiftedLeaf(layout, 'place:tasks', 1).top).toEqual([apps, tasks, hours]);
        expect(shiftedLeaf(layout, 'place:tasks', -1)).toEqual(layout);
        expect(shiftedLeaf(layout, 'app:a1', 1)).toEqual(layout);
    });

    it('writes the order of Pinned down, leaving out what is placed elsewhere', () => {
        const layout = withLeaf(EMPTY_LAYOUT, project, TOP);
        const agent = { kind: 'agent' as const, id: 'ag1', label: 'Helper' };
        expect(withPinnedOrder(layout, [project, agent, hours]).pinned).toEqual([agent, hours]);
    });

    // A phone draws no sections of Studio, and a list that has not answered draws none of its things: those stay kept.
    const studioAgents = { kind: 'studio' as const, id: 'agents', label: 'Agents' };
    const agent = { kind: 'agent' as const, id: 'ag1', label: 'Helper' };

    it('keeps what this device does not draw where it was when the order of Pinned is written down', () => {
        const layout = withLeaf(withLeaf(EMPTY_LAYOUT, studioAgents, PINNED), project, PINNED);
        expect(withPinnedOrder(layout, [agent, project]).pinned).toEqual([studioAgents, agent, project]);
        const later = withLeaf(withLeaf(withLeaf(EMPTY_LAYOUT, project, PINNED), hours, PINNED), agent, PINNED);
        expect(withPinnedOrder(later, [agent, project]).pinned).toEqual([agent, hours, project]);
    });

    it('moves a row of Pinned among the rows drawn there, and loses nothing it does not draw', () => {
        const layout = withLeaf(withLeaf(withLeaf(EMPTY_LAYOUT, project, PINNED), studioAgents, PINNED), hours, PINNED);
        // Drawn on a phone: the project and the app, with the Studio section between them hidden.
        const moved = withPinnedShift(layout, [project, hours], 'app:a1', -1);
        expect(moved.pinned.filter((entry) => entry.kind !== 'studio')).toEqual([hours, project]);
        expect(moved.pinned).toContainEqual(studioAgents);
        expect(withPinnedShift(layout, [project, hours], 'project:p1', -1)).toBe(layout);
    });
});

describe('categories', () => {
    it('makes one with a name of its own, and refuses an empty name', () => {
        const made = withHandy();
        expect(made.layout.groups).toEqual([{ id: made.id, label: 'Handy', items: [] }]);
        expect(withGroup(EMPTY_LAYOUT, '   ')).toBeNull();
        // A second one gets another id, also after the first is gone.
        const second = withGroup(made.layout, 'Other')!;
        expect(second.id).not.toBe(made.id);
    });

    it('renames, reorders and deletes; what was in a deleted one moves to Pinned', () => {
        const first = withHandy();
        const second = withGroup(first.layout, 'Other')!;
        let layout = withLeaf(second.layout, hours, first.id);
        expect(renamed(layout, first.id, 'Daily').groups[0].label).toBe('Daily');
        expect(renamed(layout, first.id, ' ')).toEqual(layout);
        expect(shiftedGroup(layout, second.id, -1).groups.map((group) => group.label)).toEqual(['Other', 'Handy']);
        layout = withoutGroup(layout, first.id);
        expect(layout.groups.map((group) => group.label)).toEqual(['Other']);
        expect(layout.pinned).toEqual([hours]);
    });
});

describe('submenus, one level deep', () => {
    const clients = (items: SubMenu['items'] = []): SubMenu => ({ kind: 'menu', id: 'm1', label: 'Clients', items });
    const withClients = (where = TOP) => withSubMenu(EMPTY_LAYOUT, ' Clients ', where)!;

    it('makes one with a name in a part of the menu, and none without a name', () => {
        const made = withClients();
        expect(made.layout.top).toEqual([clients()]);
        expect(withSubMenu(EMPTY_LAYOUT, '  ', TOP)).toBeNull();
        const handy = withHandy();
        const inHandy = withSubMenu(handy.layout, 'Clients', handy.id)!;
        expect(inHandy.layout.groups[0].items).toEqual([clients()]);
        expect(subMenus(inHandy.layout)).toEqual([{ menu: clients(), within: handy.id }]);
    });

    it('holds items: one is kept in it, moved in it and taken out of it like anywhere else', () => {
        const made = withClients();
        let layout = withLeaf(withLeaf(withLeaf(made.layout, tasks, TOP), hours, made.id), project, made.id);
        expect(layout.top).toEqual([clients([hours, project]), tasks]);
        expect(whereIs(layout, 'app:a1')).toBe(made.id);
        expect(keptPlaceIds(layout)).toEqual(['tasks']);
        layout = shiftedLeaf(layout, 'project:p1', -1);
        expect((layout.top[0] as SubMenu).items).toEqual([project, hours]);
        // From the menu into the submenu: it leaves the place it had.
        layout = withLeaf(layout, tasks, made.id);
        expect(layout.top).toEqual([clients([project, hours, tasks])]);
        expect(withoutLeaf(layout, 'app:a1').top).toEqual([clients([project, tasks])]);
    });

    it('never holds a submenu: one asked for inside a submenu comes beside it', () => {
        const made = withClients();
        const second = withSubMenu(made.layout, 'Later', made.id)!;
        expect(second.layout.top.map((entry) => entry.id)).toEqual(['m1', 'm2']);
        expect(second.layout.top.every((entry) => entry.kind === 'menu' && entry.items.length === 0)).toBe(true);
    });

    it('moves to another part of the menu with what is in it, and up and down among its neighbours', () => {
        const handy = withHandy();
        const made = withSubMenu(withLeaf(handy.layout, tasks, TOP), 'Clients', TOP)!;
        let layout = withLeaf(made.layout, hours, made.id);
        expect(shiftedLeaf(layout, 'menu:m1', -1).top.map((entry) => entry.kind)).toEqual(['menu', 'place']);
        // Asked to move by its id alone: what is stored in it comes along.
        layout = withLeaf(layout, clients(), handy.id);
        expect(layout.top).toEqual([tasks]);
        expect(layout.groups[0].items).toEqual([clients([hours])]);
        expect(whereIs(layout, 'menu:m1')).toBe(handy.id);
    });

    it('is renamed; deleted, what was in it takes its place', () => {
        const made = withClients();
        const layout = withLeaf(withLeaf(withLeaf(made.layout, tasks, TOP), hours, made.id), project, made.id);
        expect((renamed(layout, made.id, ' Customers ').top[0] as SubMenu).label).toBe('Customers');
        expect(renamed(layout, made.id, ' ')).toEqual(layout);
        expect(withoutSubMenu(shiftedLeaf(layout, 'menu:m1', 1), made.id).top).toEqual([tasks, hours, project]);
    });

    it('goes to Pinned with the rest when its category is deleted', () => {
        const handy = withHandy();
        const made = withSubMenu(handy.layout, 'Clients', handy.id)!;
        const layout = withoutGroup(withLeaf(made.layout, hours, made.id), handy.id);
        expect(layout).toEqual({ top: [], pinned: [clients([hours])], groups: [] });
    });

    it('is read back as stored: its items once, no submenu in a submenu, an id only once', () => {
        const stored = {
            top: [tasks, { kind: 'menu', id: 'm1', label: ' Clients ', items: [hours, tasks, { kind: 'menu', id: 'm9', label: 'Deeper', items: [] }] }, { kind: 'menu', id: 'm1', label: 'Twice', items: [] }],
            pinned: [hours, { kind: 'menu', id: 'm2', label: '', items: [] }],
            groups: [{ id: 'm1', label: 'Same id', items: [] }, { id: 'g1', label: 'Handy', items: [{ kind: 'menu', id: 'm3', label: 'Later', items: [project] }] }],
        };
        expect(layoutOf(stored)).toEqual({
            top: [tasks, clients([hours])],
            pinned: [],
            groups: [{ id: 'g1', label: 'Handy', items: [{ kind: 'menu', id: 'm3', label: 'Later', items: [project] }] }],
        });
    });

    it('keeps its place and what is in it when the order of Pinned is written down', () => {
        const made = withClients(PINNED);
        const layout = withLeaf(made.layout, hours, made.id);
        expect(withPinnedOrder(layout, [project, clients()]).pinned).toEqual([project, clients([hours])]);
    });
});

describe('sections of Studio and pages of the admin dashboard', () => {
    const agents = { kind: 'studio' as const, id: 'agents', label: 'Agents' };
    const people = { kind: 'admin' as const, id: 'people', label: 'People' };

    it('are kept like anything else, and the menu knows when it holds one', () => {
        const layout = withLeaf(withLeaf(EMPTY_LAYOUT, agents, TOP), people, PINNED);
        expect(layoutOf(layout)).toEqual(layout);
        expect(hasKind(layout, 'admin')).toBe(true);
        expect(hasKind(withoutLeaf(layout, 'admin:people'), 'admin')).toBe(false);
        // In a submenu counts too.
        const made = withSubMenu(EMPTY_LAYOUT, 'Manage', TOP)!;
        expect(hasKind(withLeaf(made.layout, people, made.id), 'admin')).toBe(true);
    });
});
