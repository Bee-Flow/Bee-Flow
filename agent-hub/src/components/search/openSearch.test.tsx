import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSearchHotkey, openGlobalSearch, useSearchHotkey } from './openSearch';
import PhoneSearchButton from './PhoneSearchButton';
import { PhoneMenuContext } from '../shell/phone/phoneMenuContext';

/**
 * Opening the one search from every screen: Ctrl/Cmd+K toggles it wherever
 * the focus is, and the phone's magnifier (and any screen outside the hub's
 * state) opens it by event.
 */

function Host() {
    const [open, setOpen] = useState(false);
    useSearchHotkey(setOpen);
    return <p data-testid="state">{open ? 'open' : 'closed'}</p>;
}

function phone(isPhone: boolean) {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
        matches: isPhone && query === '(max-width: 767px)', media: query, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    }));
}

afterEach(() => vi.restoreAllMocks());

describe('opening the search', () => {
    it('Ctrl+K and Cmd+K toggle it; Ctrl+Shift+K does not', async () => {
        const user = userEvent.setup();
        render(<Host />);
        await user.keyboard('{Control>}k{/Control}');
        expect(screen.getByTestId('state').textContent).toBe('open');
        await user.keyboard('{Meta>}k{/Meta}');
        expect(screen.getByTestId('state').textContent).toBe('closed');
        expect(isSearchHotkey({ key: 'K', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false })).toBe(false);
    });

    it('leaves Ctrl+K to a local quick switcher, including when the Studio rail is collapsed', async () => {
        const user = userEvent.setup();
        render(<Host />);
        const owner = render(<div data-quick-open-owner="automations" />);
        await user.keyboard('{Control>}k{/Control}');
        expect(screen.getByTestId('state')).toHaveTextContent('closed');
        await user.keyboard('{Meta>}k{/Meta}');
        expect(screen.getByTestId('state')).toHaveTextContent('closed');
        act(() => openGlobalSearch());
        expect(screen.getByTestId('state')).toHaveTextContent('open');
        owner.unmount();
        await user.keyboard('{Control>}k{/Control}');
        expect(screen.getByTestId('state')).toHaveTextContent('closed');
    });

    it('opens by event, as the phone magnifier asks', async () => {
        phone(true);
        const user = userEvent.setup();
        render(
            <PhoneMenuContext.Provider value={() => undefined}>
                <Host />
                <PhoneSearchButton />
            </PhoneMenuContext.Provider>,
        );
        await user.click(screen.getByRole('button', { name: 'Search' }));
        expect(screen.getByTestId('state').textContent).toBe('open');
        act(() => openGlobalSearch());
        expect(screen.getByTestId('state').textContent).toBe('open');
    });

    it('shows no magnifier on a desktop', () => {
        phone(false);
        render(<PhoneMenuContext.Provider value={() => undefined}><PhoneSearchButton /></PhoneMenuContext.Provider>);
        expect(screen.queryByTestId('phone-search-button')).toBeNull();
    });
});
