import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PAGE_COLUMN } from './cx';
import { LibraryPage, SettingsPage } from './PageTemplates';

describe('a library page', () => {
    it('draws a hairline under the header once the list scrolls under it, and none at the top', () => {
        render(<LibraryPage header={<h1>Documents</h1>}><p>rows</p></LibraryPage>);
        const scroller = screen.getByTestId('library-page-scroll');
        expect(scroller).not.toHaveAttribute('data-scrolled');
        scroller.scrollTop = 120;
        fireEvent.scroll(scroller);
        expect(scroller).toHaveAttribute('data-scrolled', 'true');
        expect(scroller.className).toContain('border-[var(--ui-border)]');
        scroller.scrollTop = 0;
        fireEvent.scroll(scroller);
        expect(scroller).not.toHaveAttribute('data-scrolled');
    });
});

describe('the settings page', () => {
    it('keeps every page\'s column, so its title, its section list and its section line up as on Documents', () => {
        render(<SettingsPage header={<h1>Settings</h1>} nav={<a href="#a">Account</a>}><p>section</p></SettingsPage>);
        expect(screen.getByTestId('settings-page').className).toContain('[--ui-page-width:1280px]');
        expect(screen.getByTestId('settings-row').className).toContain(PAGE_COLUMN);
        expect(screen.getByTestId('settings-column').className).not.toContain('mx-auto');
    });
});
