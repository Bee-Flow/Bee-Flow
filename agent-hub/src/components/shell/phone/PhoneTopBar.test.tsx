import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PhoneTopBar from './PhoneTopBar';
import { PhoneMenuContext } from './phoneMenuContext';

const viewport = vi.hoisted(() => ({ isMobile: true }));
vi.mock('@/hooks/useViewport', () => ({ useViewport: () => ({ isMobile: viewport.isMobile, isCompact: false }) }));
afterEach(() => { viewport.isMobile = true; });

function renderBar(openMenu: (() => void) | null) {
    render(
        <PhoneMenuContext.Provider value={openMenu}>
            <PhoneTopBar title="Cowork"><p>page</p></PhoneTopBar>
        </PhoneMenuContext.Provider>,
    );
}

describe('the phone top bar', () => {
    it('gives a screen without a bar of its own the menu button and its name', async () => {
        const openMenu = vi.fn();
        renderBar(openMenu);
        expect(screen.getByRole('heading', { name: 'Cowork' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Open the menu' }));
        expect(openMenu).toHaveBeenCalledTimes(1);
        expect(screen.getByText('page')).toBeInTheDocument();
    });

    it('renders the page alone on a desktop', () => {
        viewport.isMobile = false;
        renderBar(vi.fn());
        expect(screen.queryByTestId('phone-top-bar')).not.toBeInTheDocument();
        expect(screen.getByText('page')).toBeInTheDocument();
    });

    it('renders the page alone outside the hub, where there is no drawer', () => {
        renderBar(null);
        expect(screen.queryByTestId('phone-menu-button')).not.toBeInTheDocument();
    });
});
