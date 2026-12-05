import { AppWindow, CheckSquare, Mic } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import type { Project } from '@/api/queries/projects';
import type { MorePlace } from '@/authedApp/morePlaces';
import { EMPTY_LAYOUT, PINNED, TOP, type MenuLayout } from './menuLayout';
import { leafOfDrawn, menuView, type MenuScreen, type MenuSources } from './menuView';

/** What the menu draws of a person's own layout. */
const place = (id: MorePlace['id'], label: string, list = false): MorePlace => ({
    id, group: 'work', label, line: '', Icon: id === 'tasks' ? CheckSquare : id === 'meetings' ? Mic : AppWindow, page: id, href: `/app/${id}`, pinnable: true, list,
});
const PLACES = [place('tasks', 'Tasks'), place('meetings', 'Meetings', true), place('apps', 'Applications', true), place('forms', 'Forms', true)];
const launch = { id: 'p1', name: 'Launch' } as Project;
const audit = { id: 'p2', name: 'Audit' } as Project;
const sources = (over: Partial<MenuSources> = {}): MenuSources => ({
    places: PLACES, showProjects: true, projects: [launch, audit], pinnedProjectIds: ['p1'], agents: [{ id: 'ag1', name: 'Helper' }], favorites: ['ag1'],
    lists: { apps: [{ id: 'a1', name: 'Hours' }], forms: null, webpages: null }, ...over,
});
const NOWHERE: MenuScreen = { activeMore: null, pathname: '/app', activeProjectId: null, activeAgentId: null };
const labels = (leaves: Array<{ label: string }>) => leaves.map((leaf) => leaf.label);
const layout = (over: Partial<MenuLayout>): MenuLayout => ({ ...EMPTY_LAYOUT, ...over });

describe('menuView', () => {
    it('draws pinned projects and favourite agents under Pinned when the layout does not place them, projects first', () => {
        const view = menuView(EMPTY_LAYOUT, sources(), NOWHERE);
        expect(view.top).toEqual([]);
        expect(view.pinned.map((leaf) => [leaf.kind, leaf.label, leaf.where])).toEqual([['project', 'Launch', PINNED], ['agent', 'Helper', PINNED]]);
    });

    it('draws each item where the layout puts it, with the name it has now', () => {
        const view = menuView(layout({
            top: [{ kind: 'place', id: 'tasks' }, { kind: 'project', id: 'p1', label: 'Old name' }],
            groups: [{ id: 'g1', label: 'Handy', items: [{ kind: 'app', id: 'a1', label: 'Old hours' }, { kind: 'agent', id: 'ag1' }] }],
        }), sources(), NOWHERE);
        expect(labels(view.top)).toEqual(['Tasks', 'Launch']);
        expect(view.groups).toHaveLength(1);
        expect(labels(view.groups[0].items)).toEqual(['Hours', 'Helper']);
        expect(view.groups[0].items[0].page).toBe('apps/a1');
        // Placed elsewhere, so not under Pinned as well.
        expect(view.pinned).toEqual([]);
    });

    it('opens a list for a kept place that holds many things, not for one thing or a single page', () => {
        const view = menuView(layout({ top: [{ kind: 'place', id: 'apps' }, { kind: 'place', id: 'tasks' }, { kind: 'app', id: 'a1' }] }), sources(), NOWHERE);
        expect(view.top.map((leaf) => leaf.list)).toEqual(['apps', undefined, undefined]);
    });

    it('does not draw what this person can no longer open', () => {
        const kept = layout({
            top: [{ kind: 'place', id: 'webpages' }, { kind: 'app', id: 'gone', label: 'Unpublished' }, { kind: 'project', id: 'p2', label: 'Audit' }, { kind: 'agent', id: 'ag9', label: 'Removed' }],
        });
        // Webpages is no place for this person, the app is not in the list that answered, the project is not pinned, the agent no favourite.
        expect(menuView(kept, sources(), NOWHERE).top).toEqual([]);
    });

    it('draws a thing with the name it was kept with while its list has not answered, and a meeting always', () => {
        const kept = layout({ pinned: [{ kind: 'form', id: 'f1', label: 'Leave request' }, { kind: 'meeting', id: 'm1', label: 'Board meeting' }, { kind: 'form', id: 'f2' }] });
        const view = menuView(kept, sources({ pinnedProjectIds: [], favorites: [] }), NOWHERE);
        expect(labels(view.pinned)).toEqual(['Leave request', 'Board meeting']);
        expect(view.pinned[1].page).toBe('meetings/m1');
    });

    it('lights exactly one row: the thing on screen before its place, a kept place before More', () => {
        const kept = layout({ top: [{ kind: 'place', id: 'apps' }, { kind: 'app', id: 'a1' }] });
        const lit = (screen: Partial<MenuScreen>) => {
            const view = menuView(kept, sources(), { ...NOWHERE, ...screen });
            return { rows: [...view.top, ...view.pinned].filter((leaf) => leaf.active).map((leaf) => leaf.label), more: view.moreLit, own: view.ownPlaceLit };
        };
        expect(lit({ activeMore: 'apps', pathname: '/app/apps/a1' })).toEqual({ rows: ['Hours'], more: false, own: true });
        expect(lit({ activeMore: 'apps', pathname: '/app/apps/list' })).toEqual({ rows: ['Applications'], more: false, own: true });
        // Another app than the kept one: its place.
        expect(lit({ activeMore: 'apps', pathname: '/app/apps/a2' })).toEqual({ rows: ['Applications'], more: false, own: true });
        // A place that is not kept: More.
        expect(lit({ activeMore: 'forms', pathname: '/app/forms' })).toEqual({ rows: [], more: true, own: false });
        expect(lit({ activeMore: 'overview', pathname: '/app/more' })).toEqual({ rows: [], more: true, own: false });
        // A pinned project is lit beside its place (Projects stays lit too).
        expect(lit({ activeProjectId: 'p1', pathname: '/app/projects/p1' })).toEqual({ rows: ['Launch'], more: false, own: false });
    });

    it('stores a drawn item with the name it has now (a place needs none)', () => {
        const view = menuView(layout({ top: [{ kind: 'place', id: 'tasks' }] }), sources(), NOWHERE);
        expect(leafOfDrawn(view.top[0])).toEqual({ kind: 'place', id: 'tasks' });
        expect(leafOfDrawn(view.pinned[0])).toEqual({ kind: 'project', id: 'p1', label: 'Launch' });
        expect(view.top[0].where).toBe(TOP);
    });
});
