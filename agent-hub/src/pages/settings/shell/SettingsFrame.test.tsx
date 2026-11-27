import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhoneMenuContext } from '@/components/shell/phone/phoneMenuContext';
import { SettingsTitleBar } from './SettingsFrame';

// A phone: useViewport reads the width from matchMedia.
beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
        matches: query === '(max-width: 767px)', media: query, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    }));
});
afterEach(() => { vi.restoreAllMocks(); });

/** On a phone the settings list has the menu button every phone screen has; a section's page its back arrow. */
describe('the settings title bar on a phone', () => {
    it('shows the menu button on the section list', async () => {
        const openMenu = vi.fn();
        render(
            <PhoneMenuContext.Provider value={openMenu}>
                <SettingsTitleBar titleLabel="Settings" showMenu onBack={vi.fn()} />
            </PhoneMenuContext.Provider>,
        );
        await userEvent.click(screen.getByRole('button', { name: 'Open the menu' }));
        expect(openMenu).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    });

    it('shows the back arrow on a section page', async () => {
        const onBack = vi.fn();
        render(
            <PhoneMenuContext.Provider value={vi.fn()}>
                <SettingsTitleBar titleLabel="Memory" onBack={onBack} />
            </PhoneMenuContext.Provider>,
        );
        await userEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(onBack).toHaveBeenCalledTimes(1);
    });
});
