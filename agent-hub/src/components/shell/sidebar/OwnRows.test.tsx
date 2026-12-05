import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { PINNED, TOP } from './menuLayout';
import { fakeOwnMenu, rowsContext } from './ownMenu.fixture';
import { OwnRowList, ownSections } from './OwnRows';
import type { OwnRowsContext } from './OwnRows';

/** The rows of a person's own menu: what a click opens, and what the row's own menu does. */
const HANDY = { id: 'g1', label: 'Handy', items: [{ kind: 'place' as const, id: 'tasks' }, { kind: 'project' as const, id: 'p1' }] };

const renderTop = (ctx: OwnRowsContext, isOpen = true) => render(withQueryClient(<OwnRowList ctx={ctx} leaves={ctx.own.view.top} isOpen={isOpen} />));
const renderPinned = (ctx: OwnRowsContext) => render(withQueryClient(<OwnRowList ctx={ctx} leaves={ctx.own.view.pinned} />));
const renderSections = (ctx: OwnRowsContext) => render(withQueryClient(<>{ownSections(ctx)?.sections}</>));
const openRowMenu = (id: string) => userEvent.click(within(screen.getByTestId(`own-menu-${id}`)).getByRole('button'));

describe('a row of the menu', () => {
    it('opens a place that is one page, and the one thing kept from a list', async () => {
        const ctx = rowsContext(fakeOwnMenu({ top: [{ kind: 'place', id: 'tasks' }, { kind: 'app', id: 'a1' }] }));
        renderTop(ctx);
        await userEvent.click(screen.getByTestId('nav-tasks'));
        expect(ctx.onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'place', id: 'tasks', page: 'tasks' }));
        await userEvent.click(screen.getByTestId('menu-app-a1-open'));
        expect(ctx.onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'app', id: 'a1', label: 'Hours', page: 'apps/a1' }));
        expect(screen.queryByTestId('menu-list-apps')).toBeNull();
    });

    it('opens the list of a place that holds many things, and one of them from there', async () => {
        const ctx = rowsContext(fakeOwnMenu({ top: [{ kind: 'place', id: 'apps' }] }));
        renderTop(ctx);
        const row = screen.getByTestId('nav-apps');
        expect(row).toHaveAttribute('aria-expanded', 'false');
        await userEvent.click(row);
        expect(ctx.onOpen).not.toHaveBeenCalled();
        expect(row).toHaveAttribute('aria-expanded', 'true');
        const list = screen.getByTestId('menu-list-apps');
        expect(within(list).getByText('Hours')).toBeInTheDocument();
        await userEvent.click(within(list).getByTestId('menu-list-open-a2'));
        expect(ctx.onNavigate).toHaveBeenCalledWith('apps/a2');
        expect(screen.queryByTestId('menu-list-apps')).toBeNull();
    });

    it('keeps one thing of the list under Pinned with its pin', async () => {
        const ctx = rowsContext(fakeOwnMenu({ top: [{ kind: 'place', id: 'apps' }] }));
        renderTop(ctx);
        await userEvent.click(screen.getByTestId('nav-apps'));
        await userEvent.click(screen.getByTestId('menu-list-pin-a2'));
        expect(ctx.own.keep).toHaveBeenCalledWith({ kind: 'app', id: 'a2', label: 'Leave' }, PINNED);
    });

    it('on a phone opens the page of such a place: there is no room beside the menu', async () => {
        const ctx = rowsContext(fakeOwnMenu({ top: [{ kind: 'place', id: 'apps' }] }), { isMobile: true });
        renderTop(ctx);
        await userEvent.click(screen.getByTestId('nav-apps'));
        expect(ctx.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'apps', page: 'apps' }));
        expect(screen.queryByTestId('menu-list-apps')).toBeNull();
    });

    it('offers every part of the menu to show it in, with a tick at where it is', async () => {
        const ctx = rowsContext(fakeOwnMenu({ top: [{ kind: 'place', id: 'meetings' }], groups: [HANDY] }));
        renderTop(ctx);
        await openRowMenu('place-meetings');
        expect(screen.getAllByRole('menuitemradio').map((item) => [item.textContent, item.getAttribute('aria-checked')])).toEqual([
            ['The menu', 'true'], ['Pinned', 'false'], ['Handy', 'false'],
        ]);
        await userEvent.click(screen.getByRole('menuitemradio', { name: 'Handy' }));
        expect(ctx.own.keep).toHaveBeenCalledWith({ kind: 'place', id: 'meetings' }, 'g1');
    });

    it('asks a name for a new category and puts the row in it', async () => {
        const ctx = rowsContext(fakeOwnMenu());
        renderPinned(ctx);
        await openRowMenu('project-p1');
        await userEvent.click(screen.getByRole('menuitem', { name: 'New category…' }));
        expect(ctx.own.setNaming).toHaveBeenCalledWith({ mode: 'new', leaf: { kind: 'project', id: 'p1', label: 'Launch' } });
    });

    it('moves a row up and down among its neighbours, and takes it out of the menu', async () => {
        const ctx = rowsContext(fakeOwnMenu({ top: [{ kind: 'place', id: 'tasks' }, { kind: 'place', id: 'meetings' }] }));
        renderTop(ctx);
        await openRowMenu('place-tasks');
        // The first row cannot go further up.
        expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
        expect(ctx.own.shift).toHaveBeenCalledWith(expect.objectContaining({ id: 'tasks', where: TOP }), 1);
        await openRowMenu('place-meetings');
        expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeDisabled();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Remove from the menu' }));
        expect(ctx.own.remove).toHaveBeenCalledWith(expect.objectContaining({ kind: 'place', id: 'meetings' }));
    });

    it('says what a pinned project and a favourite agent are, after their name', () => {
        renderPinned(rowsContext(fakeOwnMenu()));
        expect(screen.getByTestId('pinned-project-p1-open')).toHaveAccessibleName('Launch, Project');
        expect(screen.getByTestId('pinned-agent-ag1-open')).toHaveAccessibleName('Helper, Agent');
    });

    it('is an icon with its name on the rail of the shut menu', async () => {
        const ctx = rowsContext(fakeOwnMenu({ top: [{ kind: 'place', id: 'tasks' }, { kind: 'project', id: 'p1' }] }));
        renderTop(ctx, false);
        expect(screen.getByTestId('pinned-project-p1')).toHaveAccessibleName('Launch, Project');
        await userEvent.click(screen.getByRole('button', { name: 'Tasks' }));
        expect(ctx.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'tasks' }));
        expect(screen.queryByTestId('own-menu-place-tasks')).toBeNull();
    });
});

describe('a category of the menu', () => {
    it('has no sections for someone without categories', () => {
        expect(ownSections(rowsContext(fakeOwnMenu()))).toBeNull();
    });

    it('lists what is in it under its name, and counts its rows', () => {
        const ctx = rowsContext(fakeOwnMenu({ groups: [HANDY, { id: 'g2', label: 'Later', items: [] }] }));
        // A heading and its rows; an empty category takes a row for "Add something".
        expect(ownSections(ctx)?.count).toBe(5);
        renderSections(ctx);
        const handy = screen.getByRole('region', { name: 'Handy' });
        expect(within(handy).getByTestId('nav-tasks')).toBeInTheDocument();
        expect(within(handy).getByTestId('pinned-project-p1-open')).toBeInTheDocument();
    });

    it('folds and unfolds on its heading', async () => {
        renderSections(rowsContext(fakeOwnMenu({ groups: [HANDY] })));
        const heading = screen.getByRole('button', { name: 'Handy' });
        expect(heading).toHaveAttribute('aria-expanded', 'true');
        await userEvent.click(heading);
        expect(heading).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByTestId('nav-tasks')).toBeNull();
        await userEvent.click(heading);
        expect(screen.getByTestId('nav-tasks')).toBeInTheDocument();
    });

    it('invites to add something while it is empty', async () => {
        const ctx = rowsContext(fakeOwnMenu({ groups: [{ id: 'g2', label: 'Later', items: [] }] }));
        renderSections(ctx);
        await userEvent.click(screen.getByTestId('sidebar-category-add-g2'));
        expect(ctx.own.setAdding).toHaveBeenCalledWith('g2');
    });

    it('is renamed, moved and deleted from the menu of its heading', async () => {
        const ctx = rowsContext(fakeOwnMenu({ groups: [HANDY, { id: 'g2', label: 'Later', items: [] }] }));
        renderSections(ctx);
        const open = () => userEvent.click(screen.getByRole('button', { name: 'Options for Handy' }));
        await open();
        expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }));
        expect(ctx.own.setNaming).toHaveBeenCalledWith({ mode: 'rename', id: 'g1', label: 'Handy' });
        await open();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
        expect(ctx.own.shiftGroup).toHaveBeenCalledWith('g1', 1);
        await open();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Add to this category…' }));
        expect(ctx.own.setAdding).toHaveBeenCalledWith('g1');
        await open();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Delete category' }));
        expect(ctx.own.removeGroup).toHaveBeenCalledWith('g1');
    });
});
