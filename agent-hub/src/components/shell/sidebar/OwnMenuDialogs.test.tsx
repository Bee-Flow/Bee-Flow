import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { tParams } from '@/test/i18n';
import { PINNED, TOP } from './menuLayout';
import { fakeOwnMenu, menuSources } from './ownMenu.fixture';
import OwnMenuDialogs, { matchingCandidates } from './OwnMenuDialogs';
import type { OwnMenu } from './useOwnMenu';

/** "Add to your menu" and the name of a category. */
const HANDY = { id: 'g1', label: 'Handy', items: [] };
const renderDialogs = (own: OwnMenu) => { render(<OwnMenuDialogs t={tParams} own={own} />); return own; };
const section = (name: string) => screen.getByRole('region', { name });
const offered = (name: string) => within(section(name)).getAllByRole('listitem').map((item) => item.querySelector('span')?.textContent);

describe('Add to your menu', () => {
    it('is not there until it is asked for', () => {
        renderDialogs(fakeOwnMenu());
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('offers everything that can be kept, by kind', () => {
        renderDialogs(fakeOwnMenu({}, menuSources(), { adding: TOP }));
        expect(screen.getByRole('dialog', { name: 'Add to your menu' })).toBeInTheDocument();
        expect(offered('Places')).toEqual(['Tasks', 'Meetings', 'Applications', 'Forms']);
        expect(offered('Projects')).toEqual(['Launch', 'Audit']);
        expect(offered('Agents')).toEqual(['Helper', 'Writer']);
        expect(offered('Applications')).toEqual(['Hours', 'Leave']);
        expect(offered('Forms')).toEqual(['Expenses']);
    });

    it('leaves out the things of a place this person does not have', () => {
        const sources = menuSources();
        renderDialogs(fakeOwnMenu({}, { ...sources, showProjects: false, places: sources.places.filter((place) => place.id !== 'apps') }, { adding: TOP }));
        expect(screen.queryByRole('region', { name: 'Applications' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Projects' })).toBeNull();
        expect(offered('Forms')).toEqual(['Expenses']);
    });

    it('adds to where it was opened for: the menu itself, or a category', async () => {
        const own = renderDialogs(fakeOwnMenu({ groups: [HANDY] }, menuSources(), { adding: 'g1' }));
        expect(screen.getByTestId('own-menu-target')).toHaveValue('g1');
        await userEvent.click(screen.getByTestId('own-menu-add-place-tasks'));
        expect(own.keep).toHaveBeenCalledWith({ kind: 'place', id: 'tasks', label: 'Tasks' }, 'g1');
        await userEvent.click(screen.getByTestId('own-menu-add-app-a1'));
        expect(own.keep).toHaveBeenCalledWith({ kind: 'app', id: 'a1', label: 'Hours' }, 'g1');
        await userEvent.click(screen.getByTestId('own-menu-add-project-p2'));
        expect(own.keep).toHaveBeenCalledWith({ kind: 'project', id: 'p2', label: 'Audit' }, 'g1');
    });

    it('lets another part of the menu be chosen', async () => {
        const own = renderDialogs(fakeOwnMenu({ groups: [HANDY] }, menuSources(), { adding: TOP }));
        expect(within(screen.getByTestId('own-menu-target')).getAllByRole('option').map((option) => option.textContent)).toEqual(['The menu', 'Pinned', 'Handy']);
        await userEvent.selectOptions(screen.getByTestId('own-menu-target'), 'g1');
        expect(own.setAdding).toHaveBeenCalledWith('g1');
    });

    it('falls back to Pinned when its category is gone', () => {
        renderDialogs(fakeOwnMenu({}, menuSources(), { adding: 'g7' }));
        expect(screen.getByTestId('own-menu-target')).toHaveValue(PINNED);
    });

    it('shows what is in the menu already, and takes it out again', async () => {
        const own = renderDialogs(fakeOwnMenu({ top: [{ kind: 'place', id: 'tasks' }] }, menuSources(), { adding: TOP }));
        const tasks = screen.getByTestId('own-menu-add-place-tasks');
        expect(tasks).toHaveAttribute('aria-pressed', 'true');
        expect(tasks).toHaveTextContent('In your menu');
        expect(screen.getByTestId('own-menu-add-agent-ag2')).toHaveAttribute('aria-pressed', 'false');
        await userEvent.click(tasks);
        expect(own.remove).toHaveBeenCalledWith({ kind: 'place', id: 'tasks', label: 'Tasks' });
        expect(own.keep).not.toHaveBeenCalled();
    });

    it('moves here what is in another part of the menu: a pinned project into a category', async () => {
        const own = renderDialogs(fakeOwnMenu({ top: [{ kind: 'place', id: 'tasks' }], groups: [HANDY] }, menuSources(), { adding: 'g1' }));
        // A pinned project and a favourite agent nobody placed are under Pinned; Tasks is directly in the menu.
        for (const id of ['own-menu-add-project-p1', 'own-menu-add-agent-ag1', 'own-menu-add-place-tasks']) expect(screen.getByTestId(id)).toHaveTextContent('Move here');
        await userEvent.click(screen.getByRole('button', { name: 'Move Launch here' }));
        expect(own.keep).toHaveBeenCalledWith({ kind: 'project', id: 'p1', label: 'Launch' }, 'g1');
        expect(own.remove).not.toHaveBeenCalled();
    });

    it('finds by name across the kinds', async () => {
        renderDialogs(fakeOwnMenu({}, menuSources(), { adding: TOP }));
        await userEvent.type(screen.getByRole('searchbox'), 'au');
        expect(screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual(['Projects']);
        // "Audit" starts with the words, "Launch" only holds them.
        expect(offered('Projects')).toEqual(['Audit', 'Launch']);
        await userEvent.type(screen.getByRole('searchbox'), 'zz');
        expect(screen.getByRole('status')).toHaveTextContent('Nothing matches.');
    });

    it('lists six of a kind and says how many more there are', () => {
        const agents = Array.from({ length: 9 }, (_, i) => ({ id: `ag${i}`, name: `Agent ${i}` }));
        renderDialogs(fakeOwnMenu({}, menuSources({ agents }), { adding: TOP }));
        expect(offered('Agents')).toHaveLength(6);
        expect(within(section('Agents')).getByText('3 more. Type a name to find one.')).toBeInTheDocument();
    });

    it('asks a name for a new category, and closes', async () => {
        const own = renderDialogs(fakeOwnMenu({}, menuSources(), { adding: TOP }));
        await userEvent.click(screen.getByTestId('own-menu-new-category'));
        expect(own.setNaming).toHaveBeenCalledWith({ mode: 'new' });
        await userEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(own.setAdding).toHaveBeenCalledWith(null);
    });
});

describe('Add to your menu: submenus, Studio and the admin dashboard', () => {
    const CLIENTS = { kind: 'menu' as const, id: 'm1', label: 'Clients', items: [] };
    const LINKS = { studio: [{ id: 'agents', label: 'Agents builder', page: 'studio/agents' }], admin: [{ id: 'people', label: 'People', page: 'admin/people' }] };

    it('offers the sections of Studio and the admin pages this person may open', async () => {
        const own = renderDialogs(fakeOwnMenu({}, menuSources({ links: LINKS }), { adding: TOP }));
        expect(offered('Studio')).toEqual(['Agents builder']);
        expect(offered('Admin')).toEqual(['People']);
        await userEvent.click(screen.getByTestId('own-menu-add-admin-people'));
        expect(own.keep).toHaveBeenCalledWith({ kind: 'admin', id: 'people', label: 'People' }, TOP);
    });

    it('offers nothing of Studio or the dashboard to someone without them', () => {
        renderDialogs(fakeOwnMenu({}, menuSources(), { adding: TOP }));
        expect(screen.queryByRole('region', { name: 'Studio' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Admin' })).toBeNull();
    });

    it('adds into a submenu, named with the part it is in', async () => {
        const own = renderDialogs(fakeOwnMenu({ groups: [{ id: 'g1', label: 'Handy', items: [CLIENTS] }] }, menuSources(), { adding: 'm1' }));
        expect(within(screen.getByTestId('own-menu-target')).getAllByRole('option').map((option) => option.textContent)).toEqual(['The menu', 'Pinned', 'Handy', 'Handy › Clients']);
        expect(screen.getByTestId('own-menu-target')).toHaveValue('m1');
        await userEvent.click(screen.getByTestId('own-menu-add-app-a1'));
        expect(own.keep).toHaveBeenCalledWith({ kind: 'app', id: 'a1', label: 'Hours' }, 'm1');
    });

    it('asks a name for a new submenu in the part that is chosen', async () => {
        const own = renderDialogs(fakeOwnMenu({ groups: [HANDY] }, menuSources(), { adding: 'g1' }));
        await userEvent.click(screen.getByTestId('own-menu-new-submenu'));
        expect(own.setNaming).toHaveBeenCalledWith({ mode: 'new-menu', where: 'g1' });
    });

    it('lists every place of More, however many', () => {
        renderDialogs(fakeOwnMenu({}, menuSources(), { adding: TOP }));
        expect(within(section('Places')).queryByText(/more\. Type a name/)).toBeNull();
    });
});

describe('the name of a submenu', () => {
    it('makes the submenu where it was asked, with the item it was asked for, and adds into it next', async () => {
        const leaf = { kind: 'place' as const, id: 'tasks' };
        const own = renderDialogs(fakeOwnMenu({}, menuSources(), { adding: TOP, naming: { mode: 'new-menu', where: 'g1', leaf } }));
        expect(screen.getByRole('dialog', { name: 'New submenu' })).toBeInTheDocument();
        await userEvent.type(screen.getByRole('textbox', { name: 'Name of the submenu' }), 'Clients{Enter}');
        expect(own.addSubMenu).toHaveBeenCalledWith('Clients', 'g1', leaf);
        expect(own.setAdding).toHaveBeenCalledWith('m9');
        expect(own.addGroup).not.toHaveBeenCalled();
    });

    it('gives a submenu another name', async () => {
        const own = renderDialogs(fakeOwnMenu({}, menuSources(), { naming: { mode: 'rename', id: 'm1', label: 'Clients', menu: true } }));
        expect(screen.getByRole('dialog', { name: 'Rename submenu' })).toBeInTheDocument();
        const name = screen.getByTestId('own-menu-category-name');
        await userEvent.clear(name);
        await userEvent.type(name, 'Customers');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(own.rename).toHaveBeenCalledWith('m1', 'Customers');
    });
});

describe('the name of a category', () => {
    it('makes a new category with the item it was asked for', async () => {
        const leaf = { kind: 'project' as const, id: 'p1', label: 'Launch' };
        const own = renderDialogs(fakeOwnMenu({}, menuSources(), { naming: { mode: 'new', leaf } }));
        const create = screen.getByRole('button', { name: 'Create' });
        // No name, no category.
        expect(create).toBeDisabled();
        await userEvent.type(screen.getByTestId('own-menu-category-name'), 'Handy');
        await userEvent.click(create);
        expect(own.addGroup).toHaveBeenCalledWith('Handy', leaf);
        expect(own.setNaming).toHaveBeenCalledWith(null);
        // Not made from "Add to your menu": that dialog stays shut.
        expect(own.setAdding).not.toHaveBeenCalled();
    });

    it('made from "Add to your menu", becomes where the next thing is added', async () => {
        const own = renderDialogs(fakeOwnMenu({}, menuSources(), { adding: TOP, naming: { mode: 'new' }, addGroup: vi.fn(() => 'g4') }));
        await userEvent.type(screen.getByTestId('own-menu-category-name'), 'Handy{Enter}');
        expect(own.addGroup).toHaveBeenCalledWith('Handy', undefined);
        expect(own.setAdding).toHaveBeenCalledWith('g4');
    });

    it('gives a category another name, starting from the one it has', async () => {
        const own = renderDialogs(fakeOwnMenu({ groups: [HANDY] }, menuSources(), { naming: { mode: 'rename', id: 'g1', label: 'Handy' } }));
        const name = screen.getByTestId('own-menu-category-name');
        expect(name).toHaveValue('Handy');
        await userEvent.clear(name);
        await userEvent.type(name, 'Daily');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(own.rename).toHaveBeenCalledWith('g1', 'Daily');
        expect(own.addGroup).not.toHaveBeenCalled();
    });
});

describe('matchingCandidates', () => {
    const leaf = (id: string, label: string) => ({ leaf: { kind: 'app' as const, id, label }, Icon: () => null }) as unknown as Parameters<typeof matchingCandidates>[0][number]['items'][number];
    const groups = [{ id: 'apps', label: 'Applications', items: [leaf('1', 'Team hours'), leaf('2', 'Hours')] }, { id: 'forms', label: 'Forms', items: [leaf('3', 'Leave')] }];

    it('keeps every group without words, and drops a group nothing matches in', () => {
        expect(matchingCandidates(groups, '').map((group) => group.id)).toEqual(['apps', 'forms']);
        expect(matchingCandidates(groups, 'hours').map((group) => group.id)).toEqual(['apps']);
    });

    it('puts a name that starts with the words first', () => {
        expect(matchingCandidates(groups, 'hours')[0].items.map((item) => item.leaf.id)).toEqual(['2', '1']);
    });
});
