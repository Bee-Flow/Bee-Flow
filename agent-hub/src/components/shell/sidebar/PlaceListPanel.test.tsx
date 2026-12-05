import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonAnswer } from '@/test/http';
import { tParams } from '@/test/i18n';
import { withQueryClient } from '@/test/queryWrapper';
import { menuPlace, menuSources } from './ownMenu.fixture';
import PlaceListPanel, { matchingThings, type PlaceListPanelProps } from './PlaceListPanel';

/** The list beside a row that holds many things: search by name, open one, keep one in the menu. */
const APPS = menuPlace('apps', 'Applications', true);

function renderPanel(over: Partial<PlaceListPanelProps> = {}) {
    const props: PlaceListPanelProps = {
        t: tParams, place: APPS, list: 'apps', lists: menuSources().lists, anchor: createRef<HTMLElement>(), close: vi.fn(),
        onNavigate: vi.fn(), isKept: () => false, onKeep: vi.fn(), onRemove: vi.fn(), ...over,
    };
    render(withQueryClient(<PlaceListPanel {...props} />));
    return props;
}
const rows = () => screen.queryAllByTestId(/^menu-list-open-/).map((row) => row.getAttribute('data-testid')?.slice('menu-list-open-'.length));

afterEach(() => { vi.unstubAllGlobals(); });

describe('PlaceListPanel', () => {
    it('lists the things of the place under its name, with the search field ready to type in', () => {
        renderPanel();
        const panel = screen.getByRole('group', { name: 'Applications' });
        expect(within(panel).getByText('Log your hours')).toBeInTheDocument();
        expect(rows()).toEqual(['a1', 'a2']);
        expect(screen.getByTestId('menu-list-search')).toHaveFocus();
    });

    it('finds by name and by description, and says when nothing matches', async () => {
        renderPanel();
        const search = screen.getByTestId('menu-list-search');
        await userEvent.type(search, 'lea');
        expect(rows()).toEqual(['a2']);
        await userEvent.clear(search);
        await userEvent.type(search, 'log your');
        expect(rows()).toEqual(['a1']);
        await userEvent.clear(search);
        await userEvent.type(search, 'zzz');
        expect(rows()).toEqual([]);
        expect(screen.getByRole('status')).toHaveTextContent('Nothing matches.');
    });

    it('opens the one that is picked, and closes', async () => {
        const props = renderPanel();
        await userEvent.click(screen.getByTestId('menu-list-open-a2'));
        expect(props.close).toHaveBeenCalled();
        expect(props.onNavigate).toHaveBeenCalledWith('apps/a2');
    });

    it('opens the place itself from the foot', async () => {
        const props = renderPanel();
        const all = screen.getByTestId('menu-list-all');
        expect(all).toHaveTextContent('Open Applications');
        await userEvent.click(all);
        expect(props.onNavigate).toHaveBeenCalledWith('apps');
    });

    it('keeps one thing in the menu with its pin, and takes a kept one out', async () => {
        const props = renderPanel({ isKept: (leaf) => leaf.id === 'a1' });
        const kept = screen.getByRole('button', { name: 'Remove Hours from the menu' });
        expect(kept).toHaveAttribute('aria-pressed', 'true');
        await userEvent.click(kept);
        expect(props.onRemove).toHaveBeenCalledWith({ kind: 'app', id: 'a1', label: 'Hours' });
        await userEvent.click(screen.getByRole('button', { name: 'Keep Leave in the menu' }));
        expect(props.onKeep).toHaveBeenCalledWith({ kind: 'app', id: 'a2', label: 'Leave' });
        // Keeping does not open anything.
        expect(props.onNavigate).not.toHaveBeenCalled();
    });

    it('names a form by its title', () => {
        renderPanel({ place: menuPlace('forms', 'Forms', true), list: 'forms' });
        expect(screen.getByTestId('menu-list-open-f1')).toHaveTextContent('Expenses');
    });

    it('says so while the list has not answered, and when it holds nothing', () => {
        renderPanel({ place: menuPlace('webpages', 'Webpages', true), list: 'webpages' });
        expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    });

    it('says when the place holds nothing yet', () => {
        renderPanel({ lists: { apps: [], forms: null, webpages: null, meetings: null } });
        expect(screen.getByRole('status')).toHaveTextContent('Nothing here yet.');
    });

    it('reads the newest meetings when it opens for Meetings, and keeps one as a meeting', async () => {
        const fetched = vi.fn(async (_url: unknown) => jsonAnswer({ transcriptions: [{ id: 'm1', title: 'Board meeting' }, { id: 'm2', title: 'Stand-up' }] }));
        vi.stubGlobal('fetch', fetched);
        const props = renderPanel({ place: menuPlace('meetings', 'Meetings', true), list: 'meetings' });
        expect(await screen.findByText('Board meeting')).toBeInTheDocument();
        expect(String(fetched.mock.calls[0]?.[0])).toContain('/api/transcriptions?limit=50');
        await userEvent.click(screen.getByRole('button', { name: 'Keep Stand-up in the menu' }));
        expect(props.onKeep).toHaveBeenCalledWith({ kind: 'meeting', id: 'm2', label: 'Stand-up' });
        await userEvent.click(screen.getByTestId('menu-list-open-m1'));
        expect(props.onNavigate).toHaveBeenCalledWith('meetings/m1');
    });
});

describe('matchingThings', () => {
    const things = [{ id: '1', name: 'Team hours' }, { id: '2', name: 'Hours' }, { id: '3', title: 'Leave', description: 'Hours off' }];

    it('gives everything without words', () => {
        expect(matchingThings(things, '  ').map((thing) => thing.id)).toEqual(['1', '2', '3']);
    });

    it('puts a name that starts with the words first', () => {
        expect(matchingThings(things, 'hours').map((thing) => thing.id)).toEqual(['2', '1', '3']);
    });
});
