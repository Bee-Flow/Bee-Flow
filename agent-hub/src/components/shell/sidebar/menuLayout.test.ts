import { describe, expect, it } from 'vitest';
import {
    EMPTY_LAYOUT, PINNED, TOP, keptPlaceIds, layoutFromPins, layoutOf, renamedGroup, shiftedGroup, shiftedLeaf, whereIs, withGroup, withLeaf,
    withPinnedOrder, withoutGroup, withoutLeaf, type MenuLayout,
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
        expect(renamedGroup(layout, first.id, 'Daily').groups[0].label).toBe('Daily');
        expect(renamedGroup(layout, first.id, ' ')).toEqual(layout);
        expect(shiftedGroup(layout, second.id, -1).groups.map((group) => group.label)).toEqual(['Other', 'Handy']);
        layout = withoutGroup(layout, first.id);
        expect(layout.groups.map((group) => group.label)).toEqual(['Other']);
        expect(layout.pinned).toEqual([hours]);
    });
});
