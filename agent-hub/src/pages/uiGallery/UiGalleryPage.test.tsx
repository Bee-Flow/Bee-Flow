import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UiGalleryPage from './UiGalleryPage';

describe('UiGalleryPage', () => {
    it('shows every building block in Light, Dark and High contrast', () => {
        render(<UiGalleryPage allowed />);
        expect(screen.getByRole('heading', { level: 1, name: 'Component gallery' })).toBeInTheDocument();

        const looks = [
            ['Light', 'light', null],
            ['Dark', 'dark', null],
            ['High contrast', 'light', 'high'],
            ['High contrast, dark', 'dark', 'high'],
        ] as const;
        for (const [name, theme, contrast] of looks) {
            const column = screen.getByRole('region', { name });
            expect(column).toHaveAttribute('data-theme', theme);
            expect(column.getAttribute('data-contrast')).toBe(contrast);
            const inside = within(column);
            expect(inside.getByRole('button', { name: /New project/ })).toBeInTheDocument();
            expect(inside.getByRole('tablist', { name: 'Project sections' })).toBeInTheDocument();
            expect(inside.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument();
            expect(inside.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
            expect(inside.getByText('Waiting for you')).toBeInTheDocument();
            expect(inside.getByRole('button', { name: 'Quote for the new office' })).toBeInTheDocument();
            expect(inside.getByRole('button', { name: /Letter/ })).toBeInTheDocument();
            expect(inside.getByText('Assignments you give Bee appear here.')).toBeInTheDocument();
            expect(inside.getAllByRole('status', { name: 'Loading' })).toHaveLength(2);
            expect(inside.getByText('Your calendar is not connected.')).toBeInTheDocument();
            expect(inside.getByText('Meeting moved to Office move')).toBeInTheDocument();
            expect(inside.getByRole('button', { name: 'Open dialog' })).toBeInTheDocument();
        }
    });

    it('opens a dialog inside its column, so it keeps that look', async () => {
        const user = userEvent.setup();
        render(<UiGalleryPage allowed />);
        const dark = screen.getByRole('region', { name: 'Dark' });
        await user.click(within(dark).getByRole('button', { name: 'Open dialog' }));
        const dialog = screen.getByRole('alertdialog', { name: 'Delete this meeting?' });
        expect(dark.contains(dialog)).toBe(true);
    });

    it('says who can open it to everyone else', () => {
        render(<UiGalleryPage allowed={false} />);
        expect(screen.getByText('Only platform administrators can open the component gallery.')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Component gallery' })).toBeNull();
    });
});
