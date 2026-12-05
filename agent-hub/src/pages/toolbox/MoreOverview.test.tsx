import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { morePlaces, type MoreAccess } from '@/authedApp/morePlaces';
import { searchPlaces } from '@/components/shell/searchPlaces';
import { withQueryClient } from '@/test/queryWrapper';
import MoreOverview from './MoreOverview';

/** More as a page: the menu's own list, so a tile never leads to an empty page. */
const t = (_key: string, fallback?: string) => fallback ?? '';
const ACCESS: MoreAccess = { meetings: true, tasks: false, apps: false, forms: true, webpages: false, approvals: false, learning: true, simpleMode: false, isMobile: false };
const NOTHING: MoreAccess = { ...ACCESS, meetings: false, forms: false, learning: false };

const renderOverview = (props: Partial<Parameters<typeof MoreOverview>[0]> = {}) => render(withQueryClient(
    <MoreOverview places={morePlaces(t, ACCESS)} pins={[]} onTogglePin={() => {}} studioPage={null} admin={false} onNavigate={() => {}} {...props} />,
));
const tiles = () => screen.getAllByTestId(/^more-tile-/).map((el) => el.getAttribute('data-testid')?.slice('more-tile-'.length));

describe('MoreOverview', () => {
    it('is headed More and lists what this person has, with their account under it', () => {
        renderOverview();
        expect(screen.getByRole('heading', { level: 1, name: 'More' })).toBeTruthy();
        expect(tiles()).toEqual(['meetings', 'forms', 'learning', 'settings']);
        expect(screen.getByTestId('more-tile-forms')).toHaveTextContent('Forms to fill in');
        // Nothing opened yet: no empty "Recently used".
        expect(screen.queryByTestId('more-recent')).toBeNull();
    });

    it('names the same places as the menu and the search', () => {
        const places = morePlaces(t, ACCESS);
        renderOverview({ places });
        const onPage = tiles().filter((id) => id !== 'settings');
        expect(onPage).toEqual(places.map((p) => p.id));
        const inSearch = searchPlaces(t, { more: ACCESS }).filter((p) => p.where === 'More').map((p) => p.id);
        expect(inSearch).toEqual(onPage);
    });

    it('opens a place', async () => {
        const onNavigate = vi.fn();
        renderOverview({ onNavigate });
        await userEvent.click(screen.getByTestId('more-tile-forms'));
        expect(onNavigate).toHaveBeenCalledWith('forms');
    });

    it('keeps a place in the menu; there is no Help here (it is in Settings)', async () => {
        const onTogglePin = vi.fn();
        renderOverview({ onTogglePin });
        await userEvent.click(screen.getByRole('button', { name: 'Keep Forms in the menu' }));
        expect(onTogglePin).toHaveBeenCalledWith('forms');
        // Meetings is a place under More like any other: in the menu for whoever keeps it there.
        expect(screen.getByTestId('more-tile-meetings')).toBeInTheDocument();
        expect(screen.queryByTestId('more-tile-help')).toBeNull();
    });

    it('with nothing published says when something appears, and still has Help and the account', () => {
        renderOverview({ places: morePlaces(t, NOTHING) });
        expect(screen.getByTestId('more-nothing-yet')).toBeTruthy();
        expect(screen.queryByTestId('more-section-work')).toBeNull();
        expect(tiles()).toEqual(['settings']);
    });

    it('shows Studio and the admin dashboard to who has them', async () => {
        const onNavigate = vi.fn();
        renderOverview({ studioPage: 'studio/start', admin: true, onNavigate });
        expect(tiles().slice(-3)).toEqual(['settings', 'studio', 'admin']);
        await userEvent.click(screen.getByTestId('more-tile-studio'));
        expect(onNavigate).toHaveBeenCalledWith('studio/start');
    });
});
