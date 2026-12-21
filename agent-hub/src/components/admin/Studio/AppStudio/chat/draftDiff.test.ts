// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { diffDefinitions } from './draftDiff';
import { KITCHEN_SINK } from '../state/sampleDefinitions';

const clone = (v: unknown) => JSON.parse(JSON.stringify(v));

describe('diffDefinitions', () => {
    it('returns empty sets for identical definitions (even different object graphs)', () => {
        const diff = diffDefinitions(KITCHEN_SINK, clone(KITCHEN_SINK));
        expect(diff.addedIds.size).toBe(0);
        expect(diff.changedIds.size).toBe(0);
        expect(diff.addedOnScreens.size).toBe(0);
    });

    it('ignores reordered storage keys at every level, including nested settings, while retaining actual menu changes', () => {
        const before = clone(KITCHEN_SINK);
        before.screens[0].settings = { enabled: true, options: { nested: true, labels: ['A', 'B'] } };
        const scrambled = JSON.parse(JSON.stringify(before), (_k, value) =>
            value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value);
        const after = { ...scrambled, nav: { ...scrambled.nav, appearance: { showSearch: true } } };
        const diff = diffDefinitions(before, after);
        expect(diff.menu).toBe('menu');
        expect(diff.changedIds).toEqual(new Set());
        expect(diff.addedIds).toEqual(new Set());
        after.screens[0].settings.options.labels.reverse();
        expect(diffDefinitions(before, after).changedIds).toEqual(new Set([before.screens[0].id]));
    });

    it('detects an added component and the screen it landed on', () => {
        const next = clone(KITCHEN_SINK);
        next.screens[0].sections[0].children.push({
            id: 'cmp_newbtn', type: 'button', visible: true,
            props: { label: 'Ping', variant: 'primary', role: 'button' },
            style: { span: 3, size: 'md', align: 'start' },
        });

        const diff = diffDefinitions(KITCHEN_SINK, next);
        expect(diff.addedIds).toEqual(new Set(['cmp_newbtn']));
        expect(diff.addedOnScreens).toEqual(new Set(['scr_dash01']));
        // The parent section only changed through its children — not "changed".
        expect(diff.changedIds.size).toBe(0);
    });

    it('detects nodes added inside containers (nested children)', () => {
        const next = clone(KITCHEN_SINK);
        const card = next.screens[0].sections[2].children[0];
        card.children.push({
            id: 'cmp_nested', type: 'text', visible: true,
            props: { text: 'Deep', muted: false },
            style: { span: 12, align: 'start', color: null, weight: 'regular' },
        });

        const diff = diffDefinitions(KITCHEN_SINK, next);
        expect(diff.addedIds.has('cmp_nested')).toBe(true);
        expect(diff.addedOnScreens.has('scr_dash01')).toBe(true);
        expect(diff.changedIds.has(card.id)).toBe(false);
    });

    it('marks a node changed when its own props change, without flagging ancestors', () => {
        const next = clone(KITCHEN_SINK);
        next.screens[0].sections[0].children[0].props.text = 'Renamed dashboard';

        const diff = diffDefinitions(KITCHEN_SINK, next);
        expect(diff.addedIds.size).toBe(0);
        expect(diff.changedIds).toEqual(new Set(['cmp_headg1']));
        expect(diff.addedOnScreens.size).toBe(0);
    });

    it('a new screen counts as an addition on itself (with its nodes)', () => {
        const next = clone(KITCHEN_SINK);
        next.screens.push({
            id: 'scr_extra1', name: 'Settings', icon: null, showInNav: true, maxWidth: 'medium',
            sections: [{
                id: 'sec_extra1', style: { padding: 4, gap: 3, background: 'none' },
                children: [{
                    id: 'cmp_extra1', type: 'heading', visible: true,
                    props: { text: 'Settings', level: 2 },
                    style: { span: 12, align: 'start', color: null },
                }],
            }],
        });

        const diff = diffDefinitions(KITCHEN_SINK, next);
        expect(diff.addedIds).toEqual(new Set(['scr_extra1', 'sec_extra1', 'cmp_extra1']));
        expect(diff.addedOnScreens).toEqual(new Set(['scr_extra1']));
    });

    it('added actions are ids without a screen', () => {
        const next = clone(KITCHEN_SINK);
        next.actions.act_newer1 = { kind: 'toast', message: 'Hi', tone: 'info' };

        const diff = diffDefinitions(KITCHEN_SINK, next);
        expect(diff.addedIds).toEqual(new Set(['act_newer1']));
        expect(diff.addedOnScreens.size).toBe(0);
    });

    it('marks a changed action', () => {
        const next = clone(KITCHEN_SINK);
        next.actions.act_toast1 = { ...next.actions.act_toast1, message: 'Different' };

        const diff = diffDefinitions(KITCHEN_SINK, next);
        expect(diff.changedIds).toEqual(new Set(['act_toast1']));
    });

    it('treats everything as added when prev is null (fresh app)', () => {
        const diff = diffDefinitions(null, KITCHEN_SINK);
        expect(diff.addedIds.has('scr_dash01')).toBe(true);
        expect(diff.addedIds.has('cmp_form01')).toBe(true);
        expect(diff.addedIds.has('act_fetch1')).toBe(true);
        expect(diff.addedOnScreens).toEqual(new Set(['scr_dash01', 'scr_form01']));
    });

    it.each([
        { appearance: { background: '#23102b' } },
        { style: 'sidebar' },
        { groups: [{ name: 'Reports', screens: ['scr_dash01'] }] },
        { links: [{ name: 'Policies' }] },
    ])('treats a menu-only change as one update without adding a fake node (%j)', nav => {
        const diff = diffDefinitions(KITCHEN_SINK, { ...KITCHEN_SINK, nav });
        expect(diff.menu).toBe('menu');
        expect(diff.changedIds.size + diff.addedIds.size + diff.addedOnScreens.size).toBe(0);
    });

    it('counts a simultaneous reorder and menu update once, ignoring inserts and removals', () => {
        const before = { screens: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
        const screens = [{ id: 'd' }, { id: 'c' }, { id: 'a' }];
        expect(diffDefinitions(before, { screens }).menu).toBe('order');
        const diff = diffDefinitions(before, { screens, nav: { style: 'tabs' } });
        expect(diff.menu).toBe('both');
        expect(diff.changedIds.size).toBe(0);
        expect(diff.addedIds).toEqual(new Set(['d']));
        expect(diffDefinitions(before, { screens: screens.slice().reverse() }).menu).toBeUndefined();
    });

    it.each(['icon', 'name', 'menuLabel', 'description', 'showInNav'])('identifies a screen edit to %s by its existing screen, once', key => {
        const before = { screens: [{ id: 'a' }] };
        const diff = diffDefinitions(before, { screens: [{ id: 'a', [key]: key === 'showInNav' ? false : 'Reports' }] });
        expect(diff.changedIds).toEqual(new Set(['a']));
        expect(diff.menu).toBeUndefined();
    });

    it('handles a null next definition', () => {
        const diff = diffDefinitions(KITCHEN_SINK, null);
        expect(diff.addedIds.size).toBe(0);
        expect(diff.changedIds.size).toBe(0);
        expect(diff.addedOnScreens.size).toBe(0);
    });
});

it('reports shared parts independently of screen changes, ignoring the build receipt', () => {
    const before = { code: { tree: 'one', build: 'first' }, design: { a: 9, b: 2 } };
    expect(diffDefinitions(before, { design: { b: 2, a: 9 }, code: { tree: 'one', build: 'next' } }).areas).toEqual([]);
    expect(diffDefinitions(before, { code: { tree: 'two' } }).areas).toEqual(['parts', 'appearance']);
    expect(diffDefinitions(before, { ...before, meta: { name: 'Next' }, roles: ['Finance'] }).areas).toEqual(['details', 'access']);
});
