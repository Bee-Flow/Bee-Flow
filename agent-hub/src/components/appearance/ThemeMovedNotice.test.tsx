import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ThemeContext from './ThemeContext';
import { ThemeMovedNotice } from './ThemeMovedNotice';

function renderWith(theme: Record<string, unknown>) {
    return render(
        <ThemeContext.Provider value={theme as never}>
            <ThemeMovedNotice />
        </ThemeContext.Provider>,
    );
}

describe('ThemeMovedNotice', () => {
    it('tells a member on a removed theme what they have now, and the dismissal is saved', async () => {
        const setUserOverride = vi.fn().mockResolvedValue(undefined);
        renderWith({ loading: false, preset: 'light', themeMovedFrom: 'sepia', setUserOverride });

        expect(screen.getByRole('status')).toHaveTextContent('The Sepia theme is no longer available, so Bee Flow now uses Light.');
        await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(setUserOverride).toHaveBeenCalledWith({ themeNoticeSeen: true });
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('explains that high contrast became a switch', () => {
        renderWith({ loading: false, preset: 'dark', highContrast: true, themeMovedFrom: 'high-contrast', setUserOverride: vi.fn() });
        expect(screen.getByRole('status')).toHaveTextContent('High contrast is now a switch next to Light, Dark and System.');
    });

    it('says nothing to everyone else', () => {
        const { container } = renderWith({ loading: false, preset: 'paper', themeMovedFrom: null, setUserOverride: vi.fn() });
        expect(container).toBeEmptyDOMElement();
    });
});
