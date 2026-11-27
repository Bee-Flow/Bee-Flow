import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileText } from 'lucide-react';
import { ListRow } from './ListRow';
import { Menu } from './Menu';
import { StatusPill } from './StatusPill';

describe('ui/ListRow', () => {
    it('opens the item from its title, with the meta line and the status beside it', async () => {
        const onOpen = vi.fn();
        render(
            <ListRow
                icon={FileText}
                title="Offerte Jansen"
                meta="Document · Kantoorverhuizing · 12 Nov"
                trailing={<StatusPill status="draft" />}
                onOpen={onOpen}
            />,
        );
        await userEvent.click(screen.getByRole('button', { name: 'Offerte Jansen' }));
        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Document · Kantoorverhuizing · 12 Nov')).toBeInTheDocument();
        expect(screen.getByText('Draft')).toBeInTheDocument();
    });

    it('keeps its menu a separate control, and shows it always on touch', async () => {
        const onOpen = vi.fn();
        const rename = vi.fn();
        render(<ListRow title="Weekly sync" onOpen={onOpen} menu={<Menu items={[{ id: 'rename', label: 'Rename', onSelect: rename }]} />} />);
        const more = screen.getByRole('button', { name: 'More' });
        expect(more.closest('div.relative')?.className).toContain('pointer-coarse:opacity-100');
        await userEvent.click(more);
        await userEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
        expect(rename).toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('is a link when it has an address, marked as the current one when selected', () => {
        render(<ListRow title="Kantoorverhuizing" href="/app/projects/p1" selected />);
        expect(screen.getByRole('link', { name: 'Kantoorverhuizing' })).toHaveAttribute('aria-current', 'page');
    });
});
